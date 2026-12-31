/** LoginView: server-mode login (#107); no wrapWithNavigation(), since there is no household to navigate yet */

import { escapeHtml } from "./BaseView";
import { getDesignTokens, getFontFaces } from "./SharedStyles";
import { FAVICON_LINKS } from "./favicon";

export interface LoginViewProps {
  /** Set after a failed login attempt; omitted on the first visit to /login. */
  error?: string;
}

export function renderLoginView(props: LoginViewProps): string {
  const errorMarkup = props.error
    ? `<p class="error" data-testid="login-error">${escapeHtml(props.error)}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Log in — fi-fore</title>
  ${FAVICON_LINKS}
  <style>${getAuthStyles()}</style>
</head>
<body>
  <div class="auth-container">
    <h1>fi-fore</h1>
    <p class="subtitle">Log in to your household</p>
    ${errorMarkup}
    <form action="/login" method="POST" class="auth-form" data-testid="login-form">
      <label for="email">Email</label>
      <input type="email" id="email" name="email" required autofocus autocomplete="username" />

      <label for="password">Password</label>
      <input type="password" id="password" name="password" required autocomplete="current-password" />

      <button type="submit" class="btn btn-primary" data-testid="login-submit">Log in</button>
    </form>
  </div>
</body>
</html>`;
}

/** Shared look for the two standalone (non-`wrapWithNavigation()`) auth screens — this and SetupView.ts (#204) */
export function getAuthStyles(): string {
  return `
    ${getFontFaces()}
    ${getDesignTokens()}
    body {
      font-family: var(--font-sans);
      font-variant-numeric: tabular-nums;
      background: var(--ground);
      margin: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
    }
    button, input, select, textarea {
      font-family: inherit;
    }
    .auth-container {
      background: var(--surface);
      border-radius: 8px;
      box-shadow: var(--card-shadow);
      padding: 2.5rem;
      width: 100%;
      max-width: 360px;
    }
    h1 {
      margin: 0 0 0.25rem;
      text-align: center;
      color: var(--text);
    }
    .subtitle {
      margin: 0 0 1.5rem;
      text-align: center;
      color: var(--text-muted);
    }
    .auth-form {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    label {
      font-weight: 600;
      color: var(--text);
      margin-top: 0.5rem;
    }
    input {
      padding: 0.6rem;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      font-size: 1rem;
    }
    .btn {
      margin-top: 1rem;
      padding: 0.7rem;
      border: none;
      border-radius: 4px;
      font-size: 1rem;
      cursor: pointer;
    }
    .btn-primary {
      background: var(--accent);
      color: var(--text-on-color);
    }
    .error {
      background: var(--danger-tint);
      color: var(--danger);
      border-radius: 4px;
      padding: 0.6rem 0.8rem;
      margin: 0 0 1rem;
      font-size: 0.9rem;
    }
    .hint {
      margin: -0.25rem 0 1rem;
      text-align: center;
      color: var(--text-muted);
      font-size: 0.85rem;
    }
  `;
}
