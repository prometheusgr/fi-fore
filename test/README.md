# Test Directory

This directory contains test scripts and fixtures for the fi-fore application.

## Structure

```
test/
├── fixtures/              # Test data files (CSV samples)
├── *_test.js             # Test scripts
└── README.md             # This file
```

## Test Files

### Import Tests

- **import_test.js** - Basic CSV import functionality
- **enhanced_import_test.js** - Advanced import scenarios
- **editable_import_test.js** - Tests for editable preview functionality
- **clean_import_test.js** - Clean import without existing data
- **validation_test.js** - CSV validation tests

### Other Tests

- **duplicate_detection_test.js** - Tests for duplicate transaction detection
- **test-db.js** - Database connection and basic operations

### Multi-household isolation tests

These two suites are the pair that pins Epic 02's guarantee: **one process, two
entry paths, no cross-household reads.** Both mount the real route handlers, so
they fail if a route ever reverts to the module-level `getService()` or a
singleton `DatabaseManager`.

- **twoHouseholds.isolation.test.js** — the server-mode path. Mounts the
  household-resolution middleware in front of the real routers and serves two
  households concurrently, asserting neither sees the other's accounts or
  transactions, including under interleaved concurrent writes.
- **desktopSingletonPath.test.js** — the desktop path. Mounts the same routers
  with *no* middleware and asserts they resolve the identical service instances
  the old `getService()` returned, that reads and writes land in the singleton
  database, and that no household database is opened at all.

When changing service resolution, run both: passing only one means the change
fixed one path by breaking the other.

## Fixtures

The `fixtures/` directory contains sample CSV files used by tests:

- **test_import.csv** - Standard import test data
- **test_editable_import.csv** - Editable import scenarios
- **test_file_with_internal_duplicates.csv** - Duplicate detection tests
- **test_invalid_amounts.csv** - Invalid amount validation
- **test_invalid_dates.csv** - Invalid date validation
- **test_mixed_validation.csv** - Multiple validation scenarios
- **sample-multi-account-export.csv** - Synthetic multi-account bank export (fictional accounts, suffixes 1111–5555); never commit a real export

## Running Tests

From the project root:

```bash
# Run individual test
node test/import_test.js

# Run validation tests
node test/validation_test.js

# Run duplicate detection
node test/duplicate_detection_test.js
```

## Note

These are development/manual tests. For automated testing, consider adding a proper test framework like Jest or Mocha in the future.
