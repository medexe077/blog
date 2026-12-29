---
title: "Wazuh 5.0.0 Security Monitoring Deployment and Detection Validation"
date: 2026-12-28
description: "Deploying a Wazuh 5.0.0 monitoring pipeline for the Project Boustia e-commerce application, and validating that four known attack classes are logged, decoded, matched by a detection rule and surfaced as findings."
tags: ["Wazuh", "SIEM", "Detection Engineering"]
---

| | |
|---|---|
| Project | Info & DataSec Project |
| Prepared by | fr0st |
| Date | December 28, 2026 |
| Monitoring platform | Wazuh 5.0.0, single-node Docker deployment |
| Monitored environment | WSL2 Ubuntu 24.04.4 LTS on Windows 11 |

## 1. Objective

This report documents the deployment of a Wazuh 5.0.0 security monitoring pipeline for the Project Boustia e-commerce application, and the validation of that pipeline against four known attack classes affecting the application. The work covers application log collection, normalization through the Wazuh Engine, authoring of detection rules, configuration of a detector, and confirmation that each attack class is correctly logged, decoded, matched against a rule, and surfaced as a security finding.

The report is limited to the defensive monitoring work carried out on the Wazuh platform. It does not describe exploitation technique or attack methodology; the test requests referenced below were used only to generate the log signatures needed to validate detection coverage.

## 2. Environment

| Component | Detail |
|---|---|
| Monitoring platform | Wazuh 5.0.0, single-node Docker deployment |
| Host system | WSL2 Ubuntu 24.04.4 LTS (Noble Numbat), x86_64, running under Windows 11 |
| Wazuh agent | Beast, agent ID 001, version 5.0.0, group default, cluster node manager |
| Monitored application | Project Boustia, an e-commerce platform |
| Application backend | Express (Node.js), port 8000 |
| Application frontend | React with Vite dev server, port 5173 |
| Application database | MySQL, database seven_store |

## 3. Log Collection Pipeline

### 3.1 Application-level logging

Two logging middlewares were wired into the application to produce structured security events in JSON Lines format, both appending to a single file, `logs/security.json`:

- `security-logger.js`, an Express middleware on the backend, tagging events such as `unknown-token`, `css-exfil`, `rce-payload`, `login-failed`, `login-success`, `recon` and `apirequest`.
- `vite-logger.js`, a Vite dev-server middleware on the frontend, tagging `proto-pollution` events when a request to the `?prefs=` parameter contains a prototype-chain key such as `__proto__`, `constructor` or `prototype`.

Each log line carries a common structure: `app`, `action`, `ip`, `method`, `path`, `status` and `user_id`.

### 3.2 Wazuh agent configuration

The Wazuh agent Beast was configured with a single `<localfile>` block in `/var/ossec/etc/ossec.conf`, reading `logs/security.json` with `log_format: json`. Agent connectivity and file ingestion were confirmed through the `wazuh-logcollector.state` file before any ruleset work began.

## 4. Ruleset Engineering

Wazuh 5.0 processes ruleset content through four spaces: Draft, Test, Custom and Standard. Content is authored in Draft, validated in Test, and only takes effect on live events once promoted to Custom. All decoders, rules and the detector described below were built following this Draft, Test, Custom progression, with a log test run in Test before each promotion to Custom.

### 4.1 Decoder configuration

By default, an event with no assigned root decoder is treated as unclassified, and an unclassified event is discarded before it reaches Discover. A custom integration named `custom-core`, category Unclassified, was created to hold a root decoder, `decoder/core-wazuh-message/0`, which parses the raw JSON payload of the event.

A second integration, `fr0stproject`, category System Activity, was created to hold the child decoder `decoder/fr0stproject/0`, with `decoder/core-wazuh-message/0` declared as its parent. This child decoder maps the application log fields into normalized fields as follows:

| Source field | Normalized field |
|---|---|
| `app` / `action` | `event.dataset` / `event.action` |
| `ip` | `source.ip` |
| `method` | `http.request.method` |
| `path` | `url.original` |
| `status` | `http.response.status_code` |
| `user_id` | `user.id` |

The Draft space was then configured with `decoder/core-wazuh-message/0` as its root decoder, and Index unclassified events was set to Off. This configuration was promoted Draft to Test to Custom, with a log test run at each stage against a sample event to confirm correct field mapping before promotion.

### 4.2 Detection rules

Four detection rules were authored under the `fr0stproject` integration, each keyed on a distinct value of `event.action`:

| Rule name | Match condition | Rule level | Description |
|---|---|---|---|
| Forged Token Admin Access | `event.action: unknown-token` | Critical | Detects a forged `expr_tok_` / `json_tok_` bearer token bypassing authentication |
| CSS Token Exfil | `event.action: css-exfil` | High | Detects CSS injection used to leak the admin API token |
| Prototype Pollution XSS | `event.action: proto-pollution` | High | Detects prototype pollution via `?prefs=` leading to DOM XSS and session token theft |
| Insecure Deserialization RCE | `event.action: rce-payload` | Critical | Detects exploitation of node-serialize insecure deserialization leading to remote command execution |

Each rule was authored with the Visual Editor, enabled, and promoted through Draft, Test and Custom.

### 4.3 Detector configuration

A detector named **Boustia fr0st Project Attack Chain Detector** was created in the Custom space, reading from the `wazuh-events-v5-system-activity` index, scoped to the `fr0stproject` integration, with all four rules above attached and active. The detector is scheduled to run every one minute, evaluating incoming events against the four rules and producing a security finding whenever a rule condition is met.

![Detector configuration](fig01.jpg "Figure 1. Detector configuration, active, four rules attached under the fr0stproject integration.")

## 5. Rule Logic Verification

Before relying on the detector against live traffic, the ruleset logic was verified directly in Log Test using a sample event carrying `action: rce-payload`. The event was first checked under the Normalization tab, confirming it parsed into 17 fields with `event.action` correctly set to `rce-payload`.

![Log test, Normalization tab](fig02.jpg "Figure 2. Log test, Normalization tab. The sample event parses into 17 fields with event.action resolved to rce-payload.")

The same event was then checked under the Detection tab. Of the four rules in the ruleset, one matched: Insecure Deserialization RCE, at Critical level. This confirmed that the rule conditions are mutually exclusive and correctly scoped to their respective action values before any live attack traffic was tested.

![Log test, Detection tab](fig03.jpg "Figure 3. Log test, Detection tab. Four rules evaluated, one matched: Insecure Deserialization RCE (Critical).")

## 6. Detection Validation Against Test Traffic

With the decoder, rule and detector configuration promoted to Custom, four test requests were issued against the running application, one for each of the four tracked action types. All four were correctly decoded and indexed, visible together in a single Discover query scoped to the application integration.

![Discover timeline](fig04.jpg "Figure 4. Discover view showing all four decoded events on a single timeline, one for each tracked action type.")

For each case, the request is shown at the terminal, followed by the corresponding event record as decoded and indexed by Wazuh in Discover.

### 6.1 Case 1: Forged Authentication Token (`unknown-token`)

A request carrying a bearer token following the pattern `expr_tok_<id>_...`, which is not a token issued by any active session, was sent to the admin customers endpoint. The request returned HTTP 200 with the full customer data set, including administrator account details, confirming that the endpoint accepted the forged token.

![Forged token request](fig05.jpg "Figure 5. Terminal output of the forged-token request against /api/admin/customers, returning HTTP 200 with full customer records.")

The same forged token pattern was also used against the theme submission endpoint, `/api/themes`. Because the backend logging middleware evaluates token validity before inspecting request content, this request was logged with `event.action: unknown-token` rather than any content-specific tag, and was correctly decoded by Wazuh with `wazuh.space.name: custom` and both the root and child decoder present in the decoder chain.

![Discover record, unknown-token](fig06.jpg "Figure 6. Discover record for a forged-token request against /api/themes, decoded with event.action set to unknown-token.")

### 6.2 Case 2: CSS-Based Token Exfiltration (`css-exfil`)

A request containing a CSS payload targeting the theme submission endpoint was sent without an authentication token. The endpoint rejected the request with HTTP 401, and the logging middleware tagged the event as `css-exfil` based on the payload content, independently of the authentication outcome. The same payload was then resubmitted with the forged token from Case 1, and was accepted and stored by the application.

![CSS payload requests](fig07.jpg "Figure 7. Terminal output of the CSS payload rejected without a token (HTTP 401, Unauthenticated), then accepted once the forged token is attached.")

Wazuh decoded the rejected request correctly, with `event.action: css-exfil` and `http.response.status_code: 401`.

![Discover record, css-exfil](fig08.jpg "Figure 8. Discover record for the CSS exfiltration payload submitted to /api/themes, decoded with event.action set to css-exfil.")

### 6.3 Case 3: DOM Prototype Pollution (`proto-pollution`)

A request to the frontend with a crafted `?prefs=` query parameter containing a `__proto__` key was sent to the Vite dev server, shown at the bottom of Figure 7. The `vite-logger.js` middleware flagged the request and logged it with `event.action: proto-pollution`. Wazuh decoded the event with `http.response.status_code: 200` and the full request path preserved in `url.original`.

![Discover record, proto-pollution](fig09.jpg "Figure 9. Discover record for the prototype pollution request, decoded with event.action set to proto-pollution.")

### 6.4 Case 4: Insecure Deserialization (`rce-payload`)

A request carrying a crafted bundle was sent to the admin theme import endpoint, `/api/admin/themes/import`, using the same forged bearer token as Case 1. The backend response confirmed that the supplied payload was executed server-side, returning the output of the `id` command:

```text
uid=1000(mkhed) gid=1000(mkhed) groups=1000(mkhed),4(adm),24(cdrom),27(sudo),30(dip),46(plugdev),100(users),1001(docker)
```

The event was logged with `event.action: rce-payload` and `http.response.status_code: 201`, and correctly decoded by Wazuh.

![Deserialization request](fig10.jpg "Figure 10. Terminal output of the deserialization payload against /api/admin/themes/import, with the executed id command output returned in the response.")

![Discover record, rce-payload](fig11.jpg "Figure 11. Discover record for the deserialization payload, decoded with event.action set to rce-payload and http.response.status_code 201.")

## 7. Automated Finding Generation

With the detector active, all four test cases were repeated to confirm that the detector, running on its one minute schedule, converts each matching event into a security finding under Threat Hunting, rather than only being visible as a raw log line in Discover. All four finding types appeared as expected, with rule levels matching their configuration: CSS Token Exfil (High), Insecure Deserialization RCE (Critical), Prototype Pollution XSS (High), and Forged Token Admin Access (Critical).

![Threat Hunting findings](fig12.jpg "Figure 12. Threat Hunting Findings view, showing all four configured findings generated from the test traffic.")

## 8. Observations

During validation, one aspect of the application logging middleware was noted. The `security-logger.js` middleware evaluates token validity before evaluating request content. As a result, a request that carries both a forged token and a content pattern that would otherwise be tagged `css-exfil` is logged only as `unknown-token`, and the content-specific tag is not produced for that request. The two tags are therefore mutually exclusive at the logging layer rather than layered.

This does not affect the detection rules built on top of the logging pipeline, since each rule is scoped to a single action value, but it is noted here as a property of the current logging implementation that should be accounted for when correlating findings.

## 9. Summary

| Finding | `event.action` | Rule level | Detector status |
|---|---|---|---|
| Forged Token Admin Access | `unknown-token` | Critical | Confirmed |
| CSS Token Exfil | `css-exfil` | High | Confirmed |
| Prototype Pollution XSS | `proto-pollution` | High | Confirmed |
| Insecure Deserialization RCE | `rce-payload` | Critical | Confirmed |

## 10. Conclusion

The Wazuh 5.0.0 monitoring pipeline for the application is fully operational. Application events are logged by the backend and frontend middlewares, collected by the Wazuh agent, correctly decoded through a custom root and child decoder pair, matched against four dedicated detection rules, and converted into security findings by an active detector on a one minute schedule. All four tracked attack classes affecting the application were tested against the running application and confirmed end to end, from the original application log line through to a finding in the Wazuh dashboard.
