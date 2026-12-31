## Supported Versions

Always the latest release.

## Reporting a Vulnerability

First of all, please immediately contact us via [email](mailto:mario@cure53.de) so we can work on a fix. [PGP key](https://keyserver.ubuntu.com/pks/lookup?op=vindex&search=0xC26C858090F70ADA)

Also, you probably qualify for a bug bounty! The fine folks over at [Fastmail](https://www.fastmail.com/) use DOMPurify for their services and added our library to their bug bounty scope. So, if you find a way to bypass or weaken DOMPurify, please also have a look at their website and the [bug bounty info](https://www.fastmail.com/about/bugbounty/).

### Before you report

- Test on the current `main` branch. The latest release may be behind.
- Show it in a real browser. Use a default or documented config.
- The attacker may only control the markup passed to `sanitize()`.
- Read the two sections below first.
- AI-assisted reports are fine, if you reproduced the issue yourself and
  understand it. We close generated reports nobody verified.

### What we consider a vulnerability

To set expectations for reporters and to help us triage quickly, the first
question we ask of any report is **what does the attacker control?**

- **Input only** - a default or reasonable configuration is defeated using only
  attacker-controlled markup passed to `sanitize()`. This is a genuine bypass
  and the kind of report we most want to receive.
- **Input plus an application choice** - the report requires the application to
  have first configured something dangerous (allowing event-handler attributes
  via a hook, supplying a permissive `ALLOWED_URI_REGEXP`, allowing event
  handlers through a custom-element predicate, and so on). We treat these as
  hardening bugs: worth fixing when an advertised guarantee has a hole, but they
  are not a default-configuration bypass, and severity is judged accordingly.
- **Unvalidated input reaching a documented API** - between the two: no
  dangerous intent is required, but the attack needs an unusual integration
  (for example passing an attacker-controlled string as a hook entry point). We
  treat these as defensive fixes.

### What we do not treat as a vulnerability

- The attack needs script that already runs in the page.
- The app's own hook, predicate or option lets the dangerous part through.
- The app keeps using a tree or string after `sanitize()` threw an error.
- The output is changed before it reaches the page, or it is parsed in a
  different way than it was sanitized.
- The issue is in one of the best-effort features listed below.
- The issue is already fixed on `main`.

We close these reports. No advisory, no CVE. If you have a small and complete
fix, please open a public issue or pull request.

Some features are best effort by design. An issue there does not break a
guarantee:

- **`SAFE_FOR_TEMPLATES` with DOM node input, `IN_PLACE` or the XHTML
  parser.** The mode is guaranteed for string input with the default HTML
  parser. A tree the HTML parser did not build, which includes a string parsed
  with `PARSER_MEDIA_TYPE: 'application/xhtml+xml'`, can change shape when it
  is parsed again as HTML, and text can join into a template expression at
  that point.
- **`SAFE_FOR_TEMPLATES` and output that is parsed differently later.** We
  scrub the tree we see. The tree can look different when the output is
  parsed again: nested deeper than the parser allows, parsed by another DOM
  than the one that sanitized it, or placed inside other elements. Text can
  then join into a template expression. This is a known limit. We do not
  patch each new shape of it. If a template engine compiles the area that
  holds sanitized markup, switch compilation off for that area. Use `v-pre`
  in Vue or `ng-non-bindable` in AngularJS.
- **`SAFE_FOR_TEMPLATES` and anything but `{{ }}`, `${ }` and `<% %>`.** Other
  template syntaxes and framework directives are not scrubbed.
- **`<selectedcontent>` allowed through configuration.** The engine copies the
  selected `<option>` into it whenever the selection changes, on its own
  schedule and also after the sanitizer has passed the element. DOMPurify
  removes the element by default, and that is the guarantee. When a
  configuration allows it, the copies are sanitized again after the walk for
  string and DOM node input. With `IN_PLACE`, a copy the engine makes during
  the walk only loses its non-allow-listed attributes: values are not checked
  and `FORBID_ATTR` is not applied. Do not combine the two for untrusted
  markup. What the engine does with this element is new and still changing.
- **`IN_PLACE` with hooks or custom elements that keep changing the tree.**
  DOMPurify fails closed where it can, see the README for the two cases it
  cannot follow.

The dividing line is about _who supplies the dangerous element_, not how severe
the consequence sounds. A report framed as "stored XSS" that requires the
application to allow `onerror` via a hook is still a hardening bug, because the
application allowed `onerror`. Configuration patterns that are safe by default
but become dangerous when enabled are documented in the wiki's [threat-model](https://github.com/cure53/DOMPurify/wiki/Security-Goals-&-Threat-Model) and
[attack-class](https://github.com/cure53/DOMPurify/wiki/Attack-Classes-&-Bypass-History) pages.

## Supply Chain Security

DOMPurify is downloaded by hundreds of millions of CI runs and dependent
applications every month. We treat its supply chain accordingly.

### Release integrity

- Every release is built and signed from a tagged commit on the `3.x` branch.
- Source archives and bundled artifacts are Sigstore-signed; `.sigstore.json`
  bundles are attached to each GitHub release.
- SLSA build provenance is generated for the bundled artifacts and attached as
  an `.intoto.jsonl` file on the release page from 3.4.3 onward.
- Git tags are annotated and GPG-signed by the maintainer. Verify with
  `git tag -v <version>`.

### Publish process

DOMPurify is published to npm **manually from the maintainer's laptop**, not
from a GitHub Actions workflow. This is a deliberate choice:

- An automated publish workflow requires a long-lived npm token stored as a
  repository secret. Any actor who can land a workflow change can reach that
  token. For a package at DOMPurify's reach, the blast radius of such a
  compromise is unacceptable.
- The npm provenance attestation produced by automated publish is valuable but
  not worth the expanded attack surface. Sigstore signing of the GitHub
  release artifacts and SLSA provenance attached to the release provide the
  audit trail that consumers need.

If you find an issue or pull request suggesting we automate npm publish or
adopt npm "trusted publishers," please be aware that this is a deliberate
policy decision and not an oversight. We will not adopt either.

### Workflow hardening

- All third-party GitHub Actions are pinned by full commit SHA. Tag-based
  references (`@v4`, `@main`) are not used anywhere in this repository.
- Every workflow runs under `step-security/harden-runner` for egress
  monitoring.
- `actions/checkout` uses `persist-credentials: false` everywhere, so the
  Git credential is not left available for later steps.
- `npm ci` is invoked with `--ignore-scripts` in every CI workflow. Dependency
  install scripts are the exfiltration path used by Shai-Hulud-class attacks;
  blocking them removes the most common compromise vector.
- Workflow-level `permissions` defaults to `contents: read`, with elevated
  permissions scoped to the specific jobs that need them (signing,
  attestations).
- No npm publish token exists as a repository secret. The only sensitive
  secret in the repository is `SCORECARD_TOKEN`, a fine-grained, repo-scoped,
  time-bounded PAT used by the daily OpenSSF Scorecard run.

### Verification

To verify a published artifact yourself:

```bash
# Verify the git tag signature
git tag -v <version>

# Verify a release artifact against its Sigstore bundle
cosign verify-blob \
  --bundle <version>.tar.gz.sigstore.json \
  --certificate-identity-regexp 'https://github.com/cure53/DOMPurify/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  <version>.tar.gz
```

The maintainer's GPG public key fingerprint is referenced above.

### Reporting supply chain concerns

If you spot a workflow, dependency, or release-process issue that you believe
weakens the supply chain, please report it via the same channel as a
vulnerability report (email above). Issues that touch the release infrastructure
are treated with the same urgency as sanitization bypasses.
