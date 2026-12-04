# Security policy

## Reporting a vulnerability

Use the private GitHub Security Advisory form at [Report a vulnerability](https://github.com/draarivpatel-ui/retrosave/security/advisories/new). Do not open a public issue, pull request or discussion with exploit details.

Never include a live secret, token, cookie, private key, victim hostname or proprietary payload in a report. Use synthetic values and redacted transcripts.

## Supported versions

| Version | Status |
| --- | --- |
| latest `main` | Supported |

Security fixes are applied to the latest state of the default branch.

## Scope

This policy covers the static RetroSave browser game and workbench, including the deterministic simulation core, replay recording and verification, sprite editor, seed forensics lab and audit exports.

In scope:

- Logic defects in the deterministic simulation core or replay verifier reachable from untrusted seed text or replay bytes in a Node context.
- Sprite sheet or bookmark parsing defects that allow prototype pollution, unexpected code execution or unsafe state corruption in Node contexts.
- A cross-site scripting or injection path through seed strings, replay tokens, sprite sheet imports or rendered workbench output.
- A replay verification bypass that lets a forged or tampered replay token verify as genuine.
- An export escaping flaw that makes generated JSON, CSV or Markdown output execute a formula or script when opened.

Out of scope:

- Browser vulnerabilities, operating system compromise or physical access to the machine.
- Damage caused by modified copies of the static application that do not come from this repository.
- Denial of service from an intentionally malformed input that only affects the local browser tab.

## Coordinated disclosure

- Acknowledgment: within 3 business days.
- Initial triage: within 14 calendar days.
- Fix or mitigation target: within 90 calendar days for confirmed reports.
- Coordinated public disclosure: up to 90 days by default, adjusted by mutual agreement when exploitation or user risk requires a different date.
