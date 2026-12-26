-- How many questions each visitor has asked the AI copilot (backend/services/questions.py).
CREATE TABLE ai_questions (
    workspace_id TEXT PRIMARY KEY DEFAULT current_workspace(),
    asked        INTEGER NOT NULL
);
ALTER TABLE ai_questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_workspace ON ai_questions USING (workspace_id = current_workspace());
