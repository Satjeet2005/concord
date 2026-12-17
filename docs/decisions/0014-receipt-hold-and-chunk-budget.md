# 0014. receiptHoldDays in the policy JSON, and the chunk token budget

Date: 2026-12-17 · Status: accepted

## Decision

- `ap_policy.json` and `PolicyConfig` gain `receiptHoldDays` (`value` 15, `source` AP-7.3), so T-14 reads the
  hold length from config, not from prose. A pinned-clause test covers AP-7.3 like the other sources.
- T-20's chunker enforces a budget of 400 estimated tokens per chunk, estimating at 3 characters per token
  (conservative, because rate-card tables of codes and digits tokenise densely). A clause over budget is split
  into row groups that each repeat the table header and keep the same `clauseId`; the chunk id carries a part
  suffix (`CT-3.2#1`, `CT-3.2#2`). A test must fail if any chunk exceeds the budget.
- Today's largest clause is 1,328 characters, which is 443 estimated tokens at 3 characters per token, so the
  rate-card clauses will split in two. That is expected.
