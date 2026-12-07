# Offpeak seller agent

The agent runs on your own computer. It claims paid tasks from an Offpeak hub, works on them during your configured capacity windows and delivers a verified ZIP. During the beta, payments are simulated. When a buyer accepts a delivery, the hub credits your beta balance with 80% of the task price.

The agent uses your own Codex CLI. If you enable Claude, it uses your own Anthropic API key. It never uses a consumer Claude subscription and never shares accounts, tokens or logins.

## Quick start

[English](docs/seller-quickstart.en.md) · [Slovensky](docs/seller-quickstart.sk.md)

After setup, use `offpeak run` to keep the agent running.

## Desktop app

Sellers who prefer not to use the command line can install the desktop app from this repository's Releases page (Windows `.exe`, macOS `.dmg`, Linux `.AppImage`). A setup wizard redeems the seller invite, checks your tools, stores your hub credential and optional Anthropic API key in the system keychain, and sets your working hours and the accepted seller terms. The agent then runs from the tray during your hours, and the local dashboard shows jobs and earnings. Builds are not code-signed yet, so Windows SmartScreen and macOS Gatekeeper warn before the first start, and there is no automatic update. The source is in `desktop/`; `npm ci` and `npm run build` there produce an installer for the current system. [Details](docs/seller-quickstart.en.md#desktop-app-recommended)

## License

- FSL-1.1-ALv2 lets you use, modify and run the agent for free, including to earn as an Offpeak seller.
- Competing commercial use is prohibited.
- Each version becomes available under Apache-2.0 two years after its release. [Full license](LICENSE.md)

Reporting security issues: see [SECURITY.md](SECURITY.md).
