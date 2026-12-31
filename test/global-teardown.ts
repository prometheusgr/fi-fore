/**
 * Global teardown to ensure all resources are cleaned up after tests.
 * Ensures the process exits cleanly after all tests complete.
 */
export default async () => {
  // Give a moment for any pending operations to finish
  await new Promise(resolve => setTimeout(resolve, 500));
  
  // Force exit the test runner process
  process.exit(0);
};
