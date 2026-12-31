/** fetchJson - the one fetch-and-parse for browser controllers (#1642) */
(function () {
  if (window.fetchJson) return;

  // fetch() resolves on HTML error pages and non-2xx JSON too; both become an Error with a readable message.
  async function readJsonResponse(response) {
    const statusText = "server returned " + response.status + " " + response.statusText;
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error(statusText);
    }
    const data = await response.json();
    if (!response.ok || data.success === false) {
      const error = data.error;
      const failure = new Error(
        (error && error.message) ||
          (typeof error === "string" && error) ||
          data.message ||
          statusText,
      );
      failure.code = error && error.code;
      failure.status = response.status;
      throw failure;
    }
    return data;
  }

  function withJsonContentType(init) {
    if (!init || typeof init.body !== "string") return init;
    const headers = { ...(init.headers || {}) };
    const hasType = Object.keys(headers).some((name) => name.toLowerCase() === "content-type");
    if (!hasType) headers["Content-Type"] = "application/json";
    return { ...init, headers };
  }

  async function fetchJson(url, init) {
    let response;
    try {
      response = await fetch(url, withJsonContentType(init));
    } catch {
      throw new Error("couldn't reach the server");
    }
    return readJsonResponse(response);
  }

  window.fetchJson = fetchJson;
})();
