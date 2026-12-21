# Reuse review

Reviewed R01–R67 inventory and the following public source and advisory pages. Signals below are a snapshot. No upstream service was connected to the app. No code imported or dependency upgraded. Advisory examples do not establish a clean vulnerability scan.

| Project and advisory index | Signal | Local decision and operational cost |
|---|---|---|
| [Keycloak](https://github.com/keycloak/keycloak) · [advisories](https://github.com/keycloak/keycloak/security/advisories) | Apache 2.0. Reviewed [reset advisory](https://github.com/keycloak/keycloak/security/advisories/GHSA-6qm4-x97f-55fh). Cached test image 26.8.3. | KEEP_EXISTING. Provider owns required actions, challenge and recovery. Maintain separate realm, upgrade testing and mapper review. [Server guide](https://www.keycloak.org/docs/latest/server_admin/) and [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation). |
| [Mastodon](https://github.com/mastodon/mastodon) · [advisories](https://github.com/mastodon/mastodon/security/advisories) | AGPL 3, December 2026 advisory activity | REJECT import. Visibility-aware feeds are relevant. Federation and a second backend exceed this scope. |
| [NodeBB](https://github.com/NodeBB/NodeBB) · [advisories](https://github.com/NodeBB/NodeBB/security/advisories) | GPL 3, [release activity](https://github.com/NodeBB/NodeBB/releases) | REJECT import. Participant permissions inform inbox review. A separate forum permission store would duplicate ownership. |
| [OpenCATS](https://github.com/opencats/OpenCATS) · [advisories](https://github.com/opencats/OpenCATS/security/advisories) | [Mixed MPL 2 and legacy CATS terms](https://github.com/opencats/OpenCATS/blob/master/LICENSE.md), June 2026 advisories. Maintenance assurance incomplete. | REJECT import. Stage progression is relevant. Separate PHP runtime and licensing review would add overhead. |
| [Synapse](https://github.com/element-hq/synapse) · [advisories](https://github.com/element-hq/synapse/security/advisories) | AGPL license signal and December 2026 advisories | REJECT import. Separate conversation membership, delivery and read states. A homeserver and federation are unnecessary for scoped inquiries. |
| [OWASP ASVS](https://github.com/OWASP/ASVS) · [security](https://github.com/OWASP/ASVS/security/advisories) | 5.0.0, CC BY-SA 4.0 | KEEP_EXISTING reference. Human review required for applicability and coverage. No runtime. |
| [PostgreSQL](https://www.postgresql.org/docs/current/sql-insert.html) | R60, existing 19.0, PostgreSQL License | KEEP_EXISTING. Unique keys, conditional conflict handling, policy and transaction checks. No second message queue or new library. Review recovery before production. |

Reverse by removing local integration changes only after restoring a compatible snapshot. Never restore a permissive authorization boundary as a production fallback.
