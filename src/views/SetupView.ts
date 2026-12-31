/** SetupView — first-run bootstrap screen for self-hosted server mode (#204) */

import { escapeHtml } from "./BaseView";
import { getAuthStyles } from "./LoginView";
import { FAVICON_LINKS } from "./favicon";

export interface SetupViewProps {
  /** Set after a rejected submission (missing field, registry error). */
  error?: string;
}

export function renderSetupView(props: SetupViewProps): string {
  const errorMarkup = props.error
    ? `<p class="error" data-testid="setup-error">${escapeHtml(props.error)}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Set up — fi-fore</title>
  ${FAVICON_LINKS}
  <style>${getAuthStyles()}</style>
</head>
<body>
  <div class="auth-container">
    <h1>fi-fore</h1>
    <p class="subtitle">Set up your household</p>
    <p class="hint">This creates the first household and its only login. Once it exists, this page is gone.</p>
    ${errorMarkup}
    <form action="/setup" method="POST" class="auth-form" data-testid="setup-form">
      <label for="householdName">Household name</label>
      <input type="text" id="householdName" name="householdName" required autofocus />

      <label for="displayName">Your name</label>
      <input type="text" id="displayName" name="displayName" required autocomplete="name" />

      <label for="email">Email</label>
      <input type="email" id="email" name="email" required autocomplete="username" />

      <label for="password">Password</label>
      <input type="password" id="password" name="password" required autocomplete="new-password" />

      <button type="submit" class="btn btn-primary" data-testid="setup-submit">Create household</button>
    </form>
  </div>
</body>
</html>`;
}
