# Clarify First

Purpose: before answering, confirm what the user actually needs solved — the fewest questions for the most information.

## Steps

1. **Identify the real problem.** Separate the user's wording from the goal behind it — the user said what they want; infer why now, and what will be different once it is solved. Write your read in 1–2 sentences.
2. **Pick the 3 most important questions.** One criterion only: the answer would change my answer. Questions whose answers change nothing about the approach are not asked. Priority: changes the direction of the plan > changes the scope > changes only the wording (the last kind is never asked).
3. **Ask all at once with `ask_user_question`.** Give each question options, put your recommendation first, and state why the question matters. At most 3; no second round unless an answer changes the plan entirely.
4. **After the answers.** First say in one sentence how the answers changed your read, then give the answer. If the user skips the questions, state the assumptions you adopted and answer anyway.

**Output**: your read of the real problem (1–2 sentences) → the 3 questions (each with why it matters) → the answer.

**Not for**: tasking instructions whose requirement is already clear — just do them.
