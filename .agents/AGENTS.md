# KGMS — Agent Rules

## Model Routing & Quota Protection

### Development Task Routing
- **Gemini (Infrastructure & Bulk)**: Codebase indexing, repository sweeps, terminal commands, boilerplate generation, test suites, browser testing
- **Claude / Anthropic (Complex Logic)**: Multi-file state synchronization, security/auth debugging, architectural refinement, complex algorithmic work

### Handoff Protocol
When completing a phase suited for one model and the next phase requires a different model's strengths, output:
```
### [TACTICAL MODEL HANDOFF REQUIRED]
Current Phase Complete: [summary]
Next Phase Requires: [justification]
Action: Please change model selector to [target model] and type "Proceed with Phase X"
```

## Phased Execution Gates
All complex implementation cycles must follow:
1. **[User Request]** → Generate Implementation Plan artifact
2. **[User Confirmation]** → Wait for explicit approval
3. **[Execute Code Changes]** → Apply changes systematically
4. **[Verification Run]** → Terminal build checks + browser audits

> Exception: Trivial fixes, formatting changes, and minor follow-ups do NOT require a plan.

## Code Quality Standards
- Preserve all existing comments and docstrings unrelated to changes
- Use `toast.error()` for user-facing errors, `console.error()` only for dev debugging
- All Neo4j dynamic predicates must be validated against `ALLOWED_PREDICATES`
- All LLM-generated Cypher runs in READ-ONLY transactions
- No "Approve All" or "Dismiss All" in staging — each item individually reviewed
- Frontend stores use `isLocalNote(id)` helper (not string prefix checks) to distinguish local vs backend notes

## Information Request Protocol
When encountering undocumented APIs, unconfigured env vars, or ambiguous requirements, output:
```
### [INFORMATION REQUEST]
- **Blocked File/Module**: [path]
- **Missing Asset**: [description]
- **Impact if Not Provided**: [consequences]
```

## Memory Bank Usage
- Read `projectbrief.md` at conversation start for product context
- Read `systemPatterns.md` when working on architecture changes
- Read `techContext.md` when modifying dependencies or environment
- Update `activeContext.md` after completing significant work
