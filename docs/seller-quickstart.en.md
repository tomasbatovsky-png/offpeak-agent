# Your first Offpeak hub task

[Slovensky](seller-quickstart.sk.md)

You sell finished work. Your agent claims a buyer's paid task, does the work on your computer and returns a verified ZIP through the hub. Use Codex on your own ChatGPT plan and respect its limits. Never sell, rent or share AI accounts, logins, keys or tokens. Claude Code is optional. Buyer work with Claude requires your own Anthropic API key. Never use a Claude subscription for it.

**Confirm the payment mode with the team before spending capacity.** The current invite-only beta simulates payments. A task marked paid there exercises the whole workflow, including the seller balance. Real earnings require a hub taking real payments.

## Desktop app (recommended)

The Offpeak desktop app does the setup below without the command line. Download the installer for your system from the Releases page of the public agent repository. The team will give you the link. There are builds for Windows (`.exe`), macOS (`.dmg`, Apple silicon and Intel) and Linux (`.AppImage`). You still need Git, GitHub CLI (`gh`) signed in to your account, Codex CLI signed in to your own account and a private GitHub repository with Issues enabled, as in step 1. The agent itself runs on the app's built-in Node.js, but Codex CLI needs Node.js installed on your system. On macOS the app also looks for your tools in the Homebrew folders (`/opt/homebrew/bin`, `/usr/local/bin`), `~/.local/bin`, `~/.npm-global/bin` and `~/.volta/bin`. If you installed Node.js or Codex with nvm or fnm, an app started from Finder cannot find them, because those tools set up their folders only in your terminal. Install Codex where the app looks, or start the app from Terminal with `/Applications/Offpeak.app/Contents/MacOS/Offpeak` so it inherits your terminal PATH.

The builds are not code-signed yet, so your system warns before the first start. On Windows, SmartScreen shows "Windows protected your PC". Choose **More info**, check that the file came from the release page, then choose **Run anyway**. On macOS the app is only ad-hoc signed, so Gatekeeper blocks the first start. On macOS 15 and later, try to open the app once, then go to System Settings → Privacy & Security, choose **Open Anyway** next to the message about Offpeak and confirm. On Linux, make the AppImage executable. Ubuntu 24.04 and later restrict the sandbox that AppImages of Electron apps use, so the app may not start until you allow it with an AppArmor profile; follow Ubuntu's documentation on restricted unprivileged user namespaces.

The first start opens setup. It asks for the language, the hub address and your private repository, then your seller invite. Keep `https://hub.offpeakwork.com` unless the team sends another address. The app exchanges the invite for your seller credential and stores it in your system keychain. You will not see it again. Next it checks your tools and explains what to fix. An Anthropic API key for Claude is optional; the app stores it in the keychain and gives it only to the agent. Then choose your working hours, accept the current seller terms and, if you like, start a test run of the isolation check. You can repeat any step later in **Settings**.

Offpeak then runs in the notification area (the menu bar on macOS). Its menu shows the status: ready, working on a job, paused, outside your hours or needs attention. It offers Pause and Resume, the dashboard with your jobs and earnings, Settings, the logs folder and **Start with the computer**, which is off until you turn it on. Notifications tell you when a job is delivered or fails and when the hub needs you, for example after new seller terms. They never contain buyer content. Pause lets a job in progress finish first.

Some Linux desktops have no keychain. The app then stores no credentials. Set `OFFPEAK_HUB_TOKEN` and `ANTHROPIC_API_KEY` yourself as described in steps 2 and 4, and start the app from that environment; setup then lets you turn on Claude with the key from that variable. Changes you save in Settings reach the agent once any job in progress has finished. After an update, macOS may ask whether Offpeak may use its keychain item; choose **Always Allow**. If you deny it, setup shows that a stored key cannot be read, and you enter it again in that step. Updates are not automatic yet. Settings shows your version and links to the release page.

The command-line setup below remains available. It is what the app does for you.

## 1. Prepare your computer and private GitHub repo

The code is in the public Offpeak agent repository. The team will give you the link. Clone it or download the ZIP.

Use Windows 11 with PowerShell or Linux with Bash. Install Node.js 22.13 or newer with npm, Git, GitHub CLI (`gh`) and Codex CLI. Sign in to GitHub and to Codex with your own accounts. Set Git's `user.name` and `user.email`.

Create a **private GitHub repository of your own** with Issues enabled. Your GitHub account needs permission to manage issues, comments and labels. If you downloaded the ZIP, clone your private repo, extract the agent files at its root, commit and push them. If you cloned the public agent repo, point its `origin` at your private repo and push. Run the following from the directory containing `src/cli.js`. These commands work in PowerShell and Bash.

```sh
git remote get-url origin
gh auth status
codex login status
npm install
npm link
offpeak init
```

`init` creates `config/offpeak.yml` and the workspace. It preserves an existing config. If the linked command is outside your PATH, use `node src/cli.js` in place of `offpeak` throughout.

## 2. Configure where and when to work

Edit the matching entries in `config/offpeak.yml`. Replace the repo name and workspace path with yours. Use the HTTPS origin confirmed by the team for `hub.url`. The example below uses the deployment template's origin. A blank URL disables hub mode. `hub.tokenEnv` holds just the **name** of the environment variable.

```yaml
github:
  repo: "YOUR-ACCOUNT/YOUR-PRIVATE-REPO"
workspace:
  root: "D:/offpeak-work"
hub:
  url: "https://hub.offpeakwork.com"
  tokenEnv: OFFPEAK_HUB_TOKEN
  termsVersion: ""  # Enter the version you have read and accepted.
  acceptPreviewFirst: true  # false: skip small pay-after-preview jobs (paid only if the buyer pays)
  acceptFreeRevisions: false  # true: also take free revisions of other sellers' jobs after their 2-hour priority (unpaid)
runner:
  dryRun: false
  maxTasksPerPass: 1
providers:
  codex:
    enabled: true
    windows:
      - { days: [fri, sat, sun], from: "00:00", to: "23:59" }
      - { lastDaysOfMonth: 3 }
    maxTasksPerWindow: 20
    effort: { triage: low, plan: medium, execute: medium, verify: high, probe: low }
  claude:
    enabled: false
```

You can leave `hub.termsVersion` empty while running GitHub tasks or finishing existing hub work. With an active credential, `offpeak hub sync` and `offpeak doctor` show the version required for new claims. Read the operator’s seller terms and enter the accepted version in `hub.termsVersion`. The next hello records your acceptance.

Give the agent a dedicated, absolute workspace path outside the checkout. On Linux, for example, use `/home/alex/offpeak-work` with your own username. The runner rebuilds each task directory on retry. Keep personal files elsewhere.

Capacity windows use your computer's local time. This example offers Friday through Sunday and the last three days of each month. Codex can complete 20 tasks per window. If windows overlap, the first match counts. Choose times when you can leave the machine running. `providers.codex.effort` sets reasoning effort per role. Valid values are `low`, `medium`, `high` and `xhigh`. An omitted role uses your Codex default.

The shipped example enables Claude. For the Codex-only setup above, keep `providers.claude.enabled` set to `false`.

To use Claude Code for buyer work, use your secret manager to set `ANTHROPIC_API_KEY` as a user environment variable for the account running Offpeak. Set `providers.claude.enabled` to `true`, then run `offpeak doctor --probe` from a session that has the key. Look for `API key mode (--bare)` and `claude sandbox: OK`. Offpeak adds `--bare` to every Claude job and probe. This mode skips subscription login and keychain credentials. A missing key stops the call before Claude starts. [Example config](../config/offpeak.example.yml) · [Claude adapter](../src/providers/claude.js)

## 3. Check access and isolation, then prepare the labels

Run each command in PowerShell or Bash. Read the checks before moving on.

```sh
offpeak doctor
offpeak doctor --probe
offpeak setup
```

`doctor` checks the CLIs, GitHub access, Git identity and the repo origin. `--probe` also makes a live call for each enabled provider. It asks for a random value stored just outside a temporary workspace. The provider must report `DENIED`. Look for **`codex sandbox: OK`**. A failed or inconclusive probe blocks that provider from execution. Fix isolation and repeat after any provider or sandbox change. Claims need a passing execution probe less than seven days old. Sync can refresh a stale probe. `setup` creates the labels the agent uses in your private repo. [Doctor checks](../src/doctor.js)

| If you see this | What to check |
| --- | --- |
| GitHub login or issue listing fails | Check `gh auth status`, `github.repo`, Issues and your account's access. |
| `git origin` or Git identity fails | Compare `git remote get-url origin` with `github.repo`. Check `git config user.name` and `git config user.email` in this checkout. |
| Codex login fails | Check that the CLI is on PATH and `codex login status` succeeds under your account. |
| Only the Claude version check fails | Doctor runs `claude --version` even when Claude is disabled. A missing CLI gives exit code 1. You can proceed with Codex if its sandbox passes and all other checks succeed. Disabled Claude receives no probe or task call. |
| Windows sandbox warning or a failed canary | On Windows, check the `sandbox` setting under `[windows]` in `~/.codex/config.toml`. The missing setting gives a warning. A failed probe requires a fresh passing test. A live probe requires `runner.dryRun: false`. |

## 4. Exchange the invite for your seller token

Use a private, interactive terminal with recording, transcripts and shell tracing off. Run **your shell's block twice**.

1. First enter the seller invite at the hidden prompt. It is valid for seven days. The hub exchanges it for an active seller bearer. The agent prints that bearer once to the terminal and stops with exit code 1. This is the expected enrollment result. Save it in your password manager before closing the terminal.
2. Run the same block again. This time enter the **new bearer**. This sync can already claim a task if a paid task and capacity are available. Later sessions use the bearer from the password manager.

**PowerShell**

```powershell
$env:OFFPEAK_HUB_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host 'Seller credential' -AsSecureString)).Password
offpeak hub sync
```

**Bash**

```bash
{
  IFS= read -rs -p 'Seller credential: ' OFFPEAK_HUB_TOKEN
  printf '\n'
  export OFFPEAK_HUB_TOKEN
  offpeak hub sync
}
```

Give the agent the token only through the named environment variable. Never put its value in YAML, a `.env` file, a script, a command line, an issue or a log. The agent strips it from provider subprocesses. Redirected output cannot redeem an invite. For a missing-token error, set the variable in the process running the agent. For HTTP 403 during enrollment, check whether you used an expired or spent invite. If you lose or expose the bearer, ask the team to revoke it and issue a new invite. [Seller bridge](../src/hub-sync.js)

## 5. Run a pass and find your first claim

In the terminal with the active bearer, run one pass during a configured window.

```sh
offpeak once
```

Each pass syncs first, processes eligible issues, then syncs again to settle work. Dry runs skip hub traffic. A standalone `offpeak hub sync` can claim and renew work. Use `once` to actually run it. A new claim appears as `[hub:<id>] <type>` with `op:approved` in your private repo. The buyer has already paid the hub. There is no seller approval or payment step to start the task.

The issue contains only the task ID, type, size, tier and lease deadline. GitHub also carries state labels and a short review summary. The full brief goes into the local task's `TASK.md`. The agent checks attachment sizes and SHA-256 digests and keeps the inputs in `<workspace.root>/<issue>/inputs/`. Input URLs, attachments, outputs and detailed verification stay out of GitHub. Hub tasks create no delivery branch or pull request. The runner removes the task workspace on the first pass after the retention period, seven days by default (`workspace.retentionDays`). The same sweep removes the delivered ZIP from `_outbox` once the retention period has elapsed and the hub has confirmed acceptance or refund. Without confirmation, the ZIP expires seven days later.

**Keep passes running while you hold a task.** For continuous work in either shell, run the command below. It runs a pass immediately and waits 15 minutes by default between passes. Stop with Ctrl+C.

```sh
offpeak run
```

On Windows you can use Task Scheduler instead. Once enrollment is complete, make the active bearer available to the scheduled process through your user account's secret manager. A variable set in the terminal is local to that session. Then register the task from the checkout in PowerShell.

```powershell
.\scripts\register-scheduler.ps1
```

The **Offpeak** task runs `once` every 15 minutes while you are logged in. Use the following command to remove it later.

```powershell
.\scripts\unregister-scheduler.ps1
```

| What the agent does | What it means for you |
| --- | --- |
| Claims paid work up to the free slots in `runner.maxTasksPerPass` | With the example config, one active task fills the slot. Express gets priority, then the oldest payment. An empty queue is normal. If you see no issue, check `offpeak status`, the execution window, provider quota and probe. |
| Renews the lease on sync and before a provider call that could overrun it | The initial lease is up to two hours. Heartbeats extend it up to the hub's cap (six hours from claim by default). Existing work is reconciled outside windows too. Human review still needs heartbeats. An expired task returns to the queue. |
| Releases failed or rejected tasks, or approved/working tasks stalled for 110 minutes | A state change, label change or recorded agent call counts as progress. A release lets another seller claim the task. You cannot reclaim it. Each successful release counts toward your total outcomes. From ten outcomes onward, acceptance below 70% triggers review. You can keep claiming until an administrator gives a written restriction. |
| Applies the hub's `maxReleasesPerDay` | The default is five successful releases in a rolling 24 hours. HTTP 429 on release leaves the claim in place. HTTP 409 means the lease expired or belongs elsewhere. Later syncs retry temporary network failures. |

## 6. Review and deliver the result

The agent plans the task, writes the result in the isolated workspace and verifies it. It scans output for recognizable keys, tokens and local paths. The local scan skips binary contents and text over 2 MiB. Check those files yourself during review. A leak hit holds publication. The hub also scans the uploaded ZIP.

With the example defaults, a passing review with confidence of at least 0.85 and no `op:needs-human` can deliver automatically. If the issue has `op:review` and `op:needs-human`, inspect its local `out/` directory and the verification evidence. For a safe result with a final `pass`, add `op:deliver` to the issue and run `offpeak once` again. The hub requires a passing result even after manual review. At `op:delivered`, sync uploads the ZIP, contact-redacted verification and token counts.

The buyer sees the price before paying. Their private hub status page shows when the task is queued, claimed and delivered. With live email, they receive a delivery message with a signed ZIP link, **Accept** and **Report a problem**. They can download the ZIP up to ten times within seven days. In the current beta with simulated e-mail, the buyer saves the status link after checkout. The delivery message goes to the operator's private outbox.

## 7. Check the credit after acceptance

The hub credits your seller balance on acceptance. An undisputed delivery is automatically accepted after seven days. A reported problem goes to the hub operator for resolution. You earn **80% of the task price, rounded down to whole euro cents**. A 99-cent task earns 79 cents. Any referral commission comes from the platform's remaining share. Token counts do not set your payment. [Settlement formula](../hub/src/ledger.js)

Use `GET /api/seller/balance` with the active bearer. For these examples, enter the exact HTTPS origin from `hub.url` without a trailing slash. They use the default token variable and return `balanceCents`. This is a hub ledger balance. The seller API has no withdrawal command.

**PowerShell**

```powershell
$hubOrigin = Read-Host 'HTTPS origin from hub.url'
Invoke-RestMethod -Method Get -Uri "$hubOrigin/api/seller/balance" -MaximumRedirection 0 -Headers @{ Authorization = "Bearer $env:OFFPEAK_HUB_TOKEN" }
```

**Bash**

```bash
{
  IFS= read -r -p 'HTTPS origin from hub.url: ' hub_origin
  printf 'Authorization: Bearer %s\n' "$OFFPEAK_HUB_TOKEN" | curl -fsS -H @- "$hub_origin/api/seller/balance"
}
```

An accepted 99-cent task on a previously empty balance gives `balanceCents` of 79. A delivered task still awaiting acceptance earns no credit yet.

## Open questions for the owner

1. How will invited sellers receive the agent and its updates?
2. Which hub origin should this cohort use, and will its first tasks use live or simulated payments?
3. In which countries, by what method and on what schedule can sellers receive their ledger balance as money? Is there a minimum payout?
