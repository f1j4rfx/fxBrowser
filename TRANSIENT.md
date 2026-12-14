# Transient UserScripts

A user script is **transient** when it should be installed but not automatically injected. Transient scripts run only when the user explicitly fires them from the app's UserScripts dialog. They are the app's answer to the “I want this available, but I don’t want it running on every page” workflow.

This document covers what transient scripts are, how the app implements them, and how to write one correctly.

---

## Why transient scripts exist

The normal userscript lifecycle is: installed → matching the current URL → injected at the declared `@run-at` timing → cleaned up on navigation. That works for scripts the user wants active continuously: ad filters, layout tweaks, dark-mode overrides.

Some scripts do not fit that model. A page editor, a bulk downloader, a one-off DOM scraper — these tools should be available on demand but have no business running on every page load. Before transient scripts, the only way to use one was:

1. Open `UserScriptsActivity`.
2. Enable the script.
3. Reload the page so the injection pipeline picks it up.
4. Use the script.
5. Disable the script.
6. Reload again to stop it.

Six steps, two reloads, and a persistent “is this on or off?” mental-model problem. Transient scripts collapse that to:

1. Tap `TabMenu → UserScripts`.
2. Tap the script's `Run` action.

The script executes in the live page. No reload. No state to remember. Navigation clears the token and the script is gone.

---

## Declaring a transient script

Add `@transient` to the userscript header:

```javascript
// ==UserScript==
// @name         Edit Element
// @namespace    element_editor_wrap
// @version      1.4
// @match        *://*/*
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// @run-at       document-end
// @transient
// ==/UserScript==
```

`@transient` takes no value — its presence is the flag. `// @transient true` and `// @transient anything` are equivalent; the parser ignores the value.

The parsed flag is exposed on `UserScript.transient_`. Everything downstream reads that field.

---

## What changes at runtime

A transient script behaves exactly like a normal userscript **when it runs**. Same GM API surface, same `@require` bundling, same `@resource` resolution, same per-page token, same per-script `window.__fxb_gm_values` cache, same `@connect` checks on `GM_xmlhttpRequest` and `GM_download`. The only difference is *when* it runs.

Concretely, two injection paths skip transient scripts:

- **`document-start` phase** (`BrowserContentProvider.buildStartPayload`) — the transient check runs before the `wantsDocumentStart()` filter.
- **`document-end` / `document-idle` phase** (`BrowserContentProvider.injectUserScripts`) — the transient check runs before the `wantsDocumentEnd()` filter.

Neither path clears the token registry first; the check simply prevents the script from being included in the payload. Transient scripts are never auto-injected, on any page, regardless of `@match` / `@include` / `@exclude`.

---

## Running a transient script

Open `TabMenu → UserScripts`. The dialog now shows two lists:

- **Scripts for this page** — every installed script whose `@match` covers the current URL, with a colored dot and a `Run` or `Enable`/`Disable` action depending on the script's kind.
- **Menu commands** — GM menu commands registered by scripts that are *currently running* on the page. Queried from the live JS context when the dialog opens, deduplicated by script + label.

Transient scripts appear in the first list with an **orange dot** and a **`Run`** action (instead of `Enable`/`Disable`). Tapping `Run`:

1. Verifies the script is enabled and actually marked transient.
2. Builds a single-script payload via `UserScriptEngine.injectOne`.
3. Registers a fresh token and calls `webView.evaluateJavascript` against the live page.
4. Shows a toast — `Ran <script name>` on success, `Failed to run <script name>` if the payload evaluation throws.

The script body runs in the page's current JS context. If the script's `@run-at` is `document-start`, that timing is irrelevant here — the page is already loaded, the injection runs immediately. The script body will need to check `document.readyState` if it depends on a fully-parsed DOM (most scripts implicitly assume `document-end` timing and work fine).

Navigation clears the token via `UserScriptEngine.Bridge.clearTokens()` on `onPageStarted`. A `Run` action from a previous page has no effect on the new one; the user must open the dialog again.

---

## Menu commands

The old model accumulated menu commands in a Java-side list during page load. Transient scripts changed that: menu commands are now stored purely in the page's JS context and queried on dialog open. This eliminates per-load bookkeeping entirely — no IPC per registration, no `MenuCommand` allocation, no dedupe pass on the app side.

What this means for script authors:

- `GM_registerMenuCommand(name, callback)` returns a command id, stores the callback under `window.__fxb_gm_menu[<script id>][<command id>]`, and stores the label under `window.__fxb_gm_menu_labels[<script id>][<command id>]`.
- **Deduplication by label is automatic within a script.** Calling `GM_registerMenuCommand('Toggle Edit', cb)` twice returns the same command id and updates the callback, rather than registering a second command.
- `GM_unregisterMenuCommand(id)` removes both the callback and the label.
- `UserScriptsMenuDialog` queries the labels map via `evaluateJavascript` when it opens, joins script names from `UserScriptStore`, and deduplicates by `(scriptId, label)` at parse time so any residual multi-fire duplicates do not appear in the UI.
- Invoking a menu command still goes through `BrowserContentProvider.invokeUserScriptMenuCommand`, which calls `window.__fxb_gm_menu[<scriptId>][<commandId>]()` directly.

For transient scripts, this is the primary discovery mechanism. A transient editor script that wants to expose a “Toggle Edit” action registers it with `GM_registerMenuCommand` — the dialog will show it in the Menu Commands section as soon as the script is running (i.e., immediately after a `Run` action).

---

## Edge cases and expectations

**Transient scripts do not survive navigation.** The token is cleared on `onPageStarted`, the JS context is discarded, the script's DOM additions are gone. This is intentional and is why transient scripts are safe — they cannot accumulate state across pages.

**Re-running is allowed.** Tapping `Run` twice injects the script twice. If the script is not idempotent, its own state (usually a `window.__fxb_<name>_installed` guard) is responsible for making repeated injections harmless. Most editor/utility scripts already carry such a guard.

**Menu commands persist until navigation.** After a transient script registers a command via `GM_registerMenuCommand`, the command stays available in the dialog's Menu Commands section for the rest of the page's lifetime. It is not tied to the script's “run count” — once registered, it stays.

**The `Run` action does not care about `@run-at`.** A transient script declared with `@run-at document-start` still runs at whatever timing the user triggers `Run`. If it depends on running before DOM parsing, it will be surprised — but this is rare for the kind of script that benefits from being transient. Editor tools, scrapers, and one-shot utilities work at any timing.

**The `Enable`/`Disable` toggle still applies.** A transient script can be disabled. A disabled transient script cannot be run — the `Run` action checks `script.enabled` and toasts “Script is disabled” if false. The distinction:

- **Disabled**: not eligible to run at all. Same as a disabled non-transient script.
- **Enabled + transient**: eligible to run via the dialog, but does not auto-inject on navigation.
- **Enabled + non-transient**: auto-injects on every matching page load. The default.

**The script is stored like any other userscript.** `@transient` does not change storage location, installation path, or the `UserScriptsActivity` management UI. It only changes injection eligibility.

**ProGuard / R8 keeps everything.** Nothing transient-related requires new keep rules. `UserScript.transient_` is a primitive field, read from a header directive at parse time and from the injection loops at runtime. No reflection.

---

## Writing a transient script

Structure:

1. **Guard against re-injection.** Use `if (window.__fxb_yourname_installed) return;` at the top of the body, or a similarly-named flag. This makes repeated `Run` actions harmless.
2. **Clean up on demand** — but only if your script actually needs to. Reloading the page removes the script's DOM additions, listeners, and styles. If the user wants the effects gone, a page reload is the natural exit. Scripts that add a floating button and wire events are fine to leave running until reload.
3. **Register menu commands you want exposed.** A single `GM_registerMenuCommand('Toggle Edit', toggleFn)` covers the common case. Deduplication is handled by the app, so registering the same label twice is a no-op.
4. **Do not assume `document-start` timing.** If the script's behavior depends on intercepting pre-parse mutations, be aware that a `Run` action on a fully-loaded page may miss those mutations. For that class of script, `@transient` is probably the wrong tool — regular `document-start` injection is the right one.

---

## Reference

- **Parsed flag**: `UserScript.transient_` (`boolean`)
- **Header directive**: `@transient` (no value)
- **Injection skip**: `BrowserContentProvider.buildStartPayload` and `BrowserContentProvider.injectUserScripts`
- **Manual injection**: `BrowserContentProvider.runTransientScript(String scriptId)`
- **Payload builder**: `UserScriptEngine.injectOne(Context, String pageUrl, UserScript, Bridge, WebView)`
- **Menu command storage**: `window.__fxb_gm_menu[<scriptId>][<commandId>]` (callbacks), `window.__fxb_gm_menu_labels[<scriptId>][<commandId>]` (labels)
- **Menu command query**: `BrowserContentProvider.queryMenuCommands(Consumer<String>)`
- **Menu command invoke**: `BrowserContentProvider.invokeUserScriptMenuCommand(String scriptId, String commandId)`
- **Dialog**: `UserScriptsMenuDialog.show(Context, BrowserContentProvider)`
