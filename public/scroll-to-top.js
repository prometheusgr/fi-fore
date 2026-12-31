/** Global scroll-to-top button functionality */

/** Initialize scroll-to-top button */
function initScrollToTopButton() {
  // Remove existing button if present
  const existingButton = document.getElementById("scroll-to-top-btn");
  if (existingButton) {
    existingButton.remove();
  }
  // A page whose rows carry their own actions at the bottom edge opts out (#2428).
  if (document.querySelector("[data-no-scroll-to-top]")) {
    if (window.scrollToTopHandler) window.removeEventListener("scroll", window.scrollToTopHandler);
    window.scrollToTopHandler = null;
    return;
  }

  // Create the scroll-to-top button
  const scrollButton = document.createElement("button");
  scrollButton.id = "scroll-to-top-btn";
  scrollButton.innerHTML = "↑ Back to Top";
  scrollButton.className = "scroll-to-top-btn hidden";
  scrollButton.title = "Scroll to top";

  // Add click handler to scroll to top
  scrollButton.addEventListener("click", function () {
    window.scrollTo({ top: 0, behavior: "smooth" });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  });

  // Add to document
  document.body.appendChild(scrollButton);

  // Show/hide based on scroll position
  let isVisible = false;
  const scrollHandler = function () {
    const scrollPosition = window.scrollY || document.documentElement.scrollTop;
    const shouldShow = scrollPosition > 400; // Show after scrolling 400px

    if (shouldShow && !isVisible) {
      scrollButton.classList.remove("hidden");
      isVisible = true;
    } else if (!shouldShow && isVisible) {
      scrollButton.classList.add("hidden");
      isVisible = false;
    }
  };

  // Remove existing scroll listeners to avoid duplicates
  if (window.scrollToTopHandler) {
    window.removeEventListener("scroll", window.scrollToTopHandler);
  }
  window.scrollToTopHandler = scrollHandler;
  window.addEventListener("scroll", scrollHandler);
}

/** Initialize on page load */
document.addEventListener("DOMContentLoaded", function () {
  initScrollToTopButton();
});

/** Re-initialize after HTMX swaps */
document.addEventListener("htmx:afterSwap", function (evt) {
  // Check if this is a full page swap or main content swap
  if (evt.detail.target.tagName === "BODY" || evt.detail.target.id === "main") {
    // Re-initialize after a short delay to ensure DOM is ready
    setTimeout(function () {
      initScrollToTopButton();
    }, 100);
  }
});
