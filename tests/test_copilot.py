"""The copilot's conversation with the model, with a scripted model and database."""

import copy
import json
from types import SimpleNamespace

import anyio
import httpx
import pytest

from backend.ai import copilot


def call(sql, show=True, content=None):
    arguments = json.dumps({"sql": sql, "show_table": show})
    function = {"name": "run_sql", "arguments": arguments}
    return {
        "role": "assistant",
        "content": content,
        "tool_calls": [{"id": "c1", "type": "function", "function": function}],
    }


def say(content):
    return {"role": "assistant", "content": content}


@pytest.fixture
def model(monkeypatch):
    """Answers with the scripted messages in turn, and records what it was sent."""
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    script, sent, ran = [], [], []

    async def post(self, url, json):
        sent.append(copy.deepcopy(json))
        reply = script.pop(0)
        request = httpx.Request("POST", "https://ai.test")
        if isinstance(reply, int):
            return httpx.Response(reply, text="account 123 is out of credits", request=request)
        return httpx.Response(200, json={"choices": [{"message": reply}]}, request=request)

    def run(sql):
        ran.append(sql)
        return [] if "nothing" in sql else [{"n": 3}]

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    monkeypatch.setattr(copilot, "run_readonly", run)
    monkeypatch.setattr(copilot, "_ro", lambda sql: [{"built_in": 1}])
    return SimpleNamespace(script=script, sent=sent, ran=ran)


def ask(question="How many payments?", history=None):
    return anyio.run(copilot.ask, question, history)


COUNT = "SELECT COUNT(*) AS n FROM public_payments"


def test_the_model_reads_the_data_and_answers(model):
    model.script += [call(COUNT + ";"), say("You made 3 payments.")]
    answer = ask(history=[{"question": "Hi", "answer": "Hello"}])
    assert (answer["explanation"], answer["rows"]) == ("You made 3 payments.", [{"n": 3}])
    assert (answer["sql"], answer["mode"], answer["error"]) == (COUNT, "llm", None)
    assert [m["content"] for m in model.sent[0]["messages"][1:]] == [
        "Hi",
        "Hello",
        "How many payments?",
    ]
    result = model.sent[1]["messages"][-1]
    assert (result["role"], json.loads(result["content"])) == (
        "tool",
        {"row_count": 1, "rows": [{"n": 3}]},
    )


def test_a_refused_query_never_runs_and_the_model_can_correct_it(model):
    model.script += [call("SELECT email FROM app_users"), call(COUNT), say("3.")]
    answer = ask()
    assert "not allowed: app_users" in model.sent[1]["messages"][-1]["content"]
    assert model.ran == [COUNT]
    assert answer["sql"] == COUNT


def test_an_answer_written_next_to_the_last_query_counts(model):
    model.script += [call(COUNT, content="You made 3 payments."), say("")]
    assert ask()["explanation"] == "You made 3 payments."


def test_only_the_query_marked_for_the_user_becomes_the_table(model):
    check = f"{COUNT} WHERE 'nothing' = ''"
    model.script += [call(COUNT), call(check, show=False), say("3, no problems.")]
    answer = ask()
    assert (answer["rows"], answer["sql"]) == ([{"n": 3}], f"{COUNT};\n\n{check}")
    model.script += [call(COUNT, show=False), say("3.")]
    assert ask()["rows"] == []


def test_the_last_call_must_answer(model):
    model.script += [call(COUNT)] * (copilot.MAX_MODEL_CALLS - 1) + [say("3.")]
    assert ask()["explanation"] == "3."
    assert [s["tool_choice"] for s in model.sent] == ["auto"] * (copilot.MAX_MODEL_CALLS - 1) + [
        "none"
    ]


def test_a_note_before_the_last_query_is_no_answer(model):
    model.script += [call(COUNT, content="Let me check.")] * copilot.MAX_MODEL_CALLS
    answer = ask("Top vendors by spend")
    assert (answer["mode"], answer["rows"]) == ("rule_based", [{"built_in": 1}])


def test_the_table_flag_may_be_text(model):
    model.script += [call(COUNT, show="true"), say("3."), call(COUNT, show="false"), say("3.")]
    assert [ask()["rows"], ask()["rows"]] == [[{"n": 3}], []]


@pytest.mark.parametrize("reply", [402, say(""), say(None)])
def test_a_failing_model_falls_back_without_telling_why(model, reply):
    model.script.append(reply)
    answer = ask("Top vendors by spend")
    assert (answer["mode"], answer["rows"]) == ("rule_based", [{"built_in": 1}])
    assert answer["error"] == "The AI model did not answer, so this is a built-in answer."


def test_the_provider_follows_the_key(monkeypatch):
    assert copilot._provider() is None
    monkeypatch.setenv("OPENAI_API_KEY", "a")
    monkeypatch.setenv("OPENAI_BASE_URL", "http://localhost:1234/v1/")
    monkeypatch.setenv("OPENAI_MODEL", "local")
    assert copilot._provider() == ("http://localhost:1234/v1", "a", "local")
    monkeypatch.setenv("OPENROUTER_API_KEY", "b")
    monkeypatch.setenv("OPENROUTER_MODEL", "")
    url, key, model_name = copilot._provider()
    assert (url, key) == ("https://openrouter.ai/api/v1", "b") and model_name


def test_control_violation_counts_work_without_an_api_key_and_are_sorted(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setattr(
        copilot.ledger.db,
        "fetch_all",
        lambda sql: [
            {"rule_id": "C1", "severity": "HIGH", "count": 2},
            {"rule_id": "C1", "severity": "LOW", "count": 1},
            {"rule_id": "C2", "severity": "HIGH", "count": 5},
            {"rule_id": "C7", "severity": "MEDIUM", "count": 3},
        ],
    )

    answer = ask("How many controls failed?")

    assert answer["mode"] == "rule_based"
    assert answer["explanation"] == "Financial control violations by control, highest first."
    assert [(row["rule_id"], row["count"]) for row in answer["rows"][:3]] == [
        ("C2", 5),
        ("C1", 3),
        ("C7", 3),
    ]


def test_filtered_control_questions_do_not_return_overall_counts(monkeypatch):
    def unexpected_summary():
        pytest.fail("Filtered question returned overall counts")

    monkeypatch.setattr(copilot.ledger, "controls_summary", unexpected_summary)
    answer = copilot._stub_answer("How many controls failed last month?")
    assert answer["rows"] == []
    assert "overall violation counts only" in answer["explanation"]
