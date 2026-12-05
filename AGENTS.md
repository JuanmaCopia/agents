<!-- BEGIN agents:knowledge -->
## Repository knowledge

- Before working in this repository, read `.agents/knowledge/REGISTRY.yaml` if it
  exists, then open only the knowledge files whose summaries match the task.
- Treat `.agents/knowledge/` as the decisions made so far, not law. Before applying
  a rule, judge whether it fits the case and still serves its original reason. When
  it does not, say so and propose an exception or a rule change instead of silently
  obeying it or citing it as a blocker. The rule holds until the user approves a
  change.
- Before finishing work, correct or delete knowledge entries your change made
  false.
- Run the `curate-knowledge` skill when finished work or a code review settles a
  durable decision, invariant, or convention that future sessions could not
  recover from the code.
<!-- END agents:knowledge -->
