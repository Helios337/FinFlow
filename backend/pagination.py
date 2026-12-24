"""Pagination and filter helpers shared by list endpoints."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Annotated

from fastapi import Query

from . import db

MAX_PAGE_SIZE = 200
MAX_PAGE = 1_000_000  # keeps OFFSET inside PostgreSQL's bigint


@dataclass
class PageParams:
    page: int
    page_size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def page_params(
    page: Annotated[int, Query(ge=1, le=MAX_PAGE)] = 1,
    page_size: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = 25,
) -> PageParams:
    return PageParams(page, page_size)


@dataclass
class Where:
    """Accumulates parameterized WHERE clauses. Values are always bound."""

    clauses: list[str] = field(default_factory=list)
    params: dict = field(default_factory=dict)

    def eq(self, column: str, value, name: str | None = None) -> Where:
        if value not in (None, ""):
            key = name or column.split(".")[-1]
            self.clauses.append(f"{column} = :{key}")
            self.params[key] = value
        return self

    def search(self, columns: list[str], q: str | None) -> Where:
        if q and q.strip():
            # % and _ are LIKE wildcards; people who type them mean the characters.
            literal = re.sub(r"([\\%_])", r"\\\1", q.strip())
            self.params["q"] = f"%{literal}%"
            self.clauses.append("(" + " OR ".join(f"{c} ILIKE :q" for c in columns) + ")")
        return self

    def add(self, clause: str, **params) -> Where:
        self.clauses.append(clause)
        self.params.update(params)
        return self

    @property
    def sql(self) -> str:
        return ("WHERE " + " AND ".join(self.clauses)) if self.clauses else ""


def paginate(
    select: str,
    from_sql: str,
    where: Where,
    order_by: str,
    page: PageParams,
) -> dict:
    """Run a page query and its count. order_by must come from an allowlist."""
    params = {**where.params, "limit": page.page_size, "offset": page.offset}
    items = db.fetch_all(
        f"SELECT {select} FROM {from_sql} {where.sql} ORDER BY {order_by} "
        "LIMIT :limit OFFSET :offset",
        params,
    )
    total = db.fetch_value(f"SELECT COUNT(*) FROM {from_sql} {where.sql}", where.params)
    return {
        "items": items,
        "total": int(total or 0),
        "page": page.page,
        "page_size": page.page_size,
    }


def order_clause(sort: str | None, allowed: dict[str, str], default: str) -> str:
    """Map a client sort key like '-amount' to a vetted SQL ORDER BY."""
    if not sort:
        return default
    desc = sort.startswith("-")
    column = allowed.get(sort.lstrip("-"))
    if column is None:
        return default
    return f"{column} {'DESC' if desc else 'ASC'} NULLS LAST"
