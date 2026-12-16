# Changelog — FondPeace Agent

## 1.0.0 — FondPeace Rebrand, Activity Hub & UX Overhaul

- **FondPeace Identity:** Complete rebrand from `hellogemini-agent` to `fondpeace.fondpeace-agent` with crisp cobalt-cyan **FP** monogram icons (`media/icon.png` + `media/fondpeace-activity.svg`).
- **Left Activity Bar Hub (`FondPeace Agent`):** Dedicated Activity Bar view listing all **10 Specialist Agents** (`Coder`, `Architect`, `Debugger`, `Refactorer`, `Tester`, `Reviewer`, `Security Auditor`, `Researcher`, `Planner`, `Self-Improver`), one-click role launch, quick shortcuts (`Ctrl+L`, `Ctrl+I`, `Ctrl+Shift+M`), Control Center access, and Extensions discovery (`@builtin fondpeace`).
- **Clean Typography & Layout:** Upgraded Chat & Agent Workspace CSS with comfortable legible font sizing (`12px–13.5px`), non-truncated header title (`FondPeace`), unclipped input placeholders, and generous card spacing.
- **Standalone `.vsix` Packaging:** Ready for installation across FondPeace Studio, VSCodium, and VS Code, or publishing to Open VSX / VS Marketplace.
- **Duplicate Rules Fix:** `sidecar/improver.py` now cleanly deduplicates repeated workspace agent rule blocks and stores managed configurations under `.fondpeace/` while keeping seamless read-fallback compatibility for `.hellogemini/`.
- **State Migration:** Automatically reads legacy `hellogemini.*` SecretStorage keys and workspace sessions if present before saving under `fondpeace.*`.
