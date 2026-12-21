# B06 execution paths

~~~mermaid
flowchart TD
  Login --> Provider[Keycloak code and PKCE]
  Provider --> Callback{Signed claims and transaction valid}
  Callback -->|no| Retry[Login error]
  Callback -->|yes| Session[Session bridge and saved account stage]
  Session -->|incomplete| Stage[Next required screen]
  Session -->|ready| Screen[Allowed screen or Home]
  Screen --> Task[Submit assessment or use cleared work]
  Task --> Draft[Save draft and basis]
  Draft --> Consent[Choose contact consent]
  Consent --> Gate{Identity and evidence valid}
  Gate -->|no| Draft
  Gate -->|yes| Application[Application and owner inbox]
  Application --> Decision{Owner and matching revision}
  Decision -->|stale| Reload[Reload current state]
  Decision -->|shortlist| Round[Interview and candidate notice]
  Decision -->|reject| Notice[Respectful notice]
  Application --> Thread[Two-party message and optional notice]
~~~

~~~mermaid
flowchart LR
  Owner --> Check{Verified project and fresh MFA}
  Check -->|deny| Closed[No new workspace]
  Check -->|allow| Provision[Provisioning]
  Provision -->|both policies confirmed| Ready[Ready with zero candidates]
  Ready --> Grant[Temporary advisor access]
  Grant -->|suspend or revoke or expire| Deny[No advisor visibility]
~~~

Only navigation resumes. No POST is replayed during sign-in. Application state does not create candidate membership. Collaboration invitation and acceptance remain outside this checkpoint.
