# Views Directory

This directory contains view components responsible for generating HTML for different pages/sections of the application. This separation follows the Model-View-Controller (MVC) pattern and improves code maintainability.

## Architecture

The views are designed to be:

- **Pure Functions**: No side effects, just data in → HTML out
- **Testable**: Easy to unit test HTML generation logic
- **Reusable**: Can be used from multiple routes if needed
- **Maintainable**: UI logic separated from business logic

## Current Views

### TransactionsView.ts

Generates the complete transactions grid page including:

#### Features

- **Advanced Filtering**: Date range, category, account, description, amount range
- **Column Sorting**: Click any column header to sort (ASC/DESC toggle)
- **Pagination**: Navigate through large datasets efficiently
- **Statistics Summary**: Real-time financial metrics for filtered data
- **Responsive Design**: Works on desktop, tablet, and mobile

#### Functions

- `generateTransactionsView()` - Main entry point, orchestrates all sections
- `generateFiltersSection()` - Filter controls UI
- `generateStatisticsSection()` - Compact financial summary cards
- `generateResultsSummary()` - Pagination info with date range
- `generateTransactionsTable()` - Sortable data grid
- `generatePaginationControls()` - Page navigation buttons
- `generateClientScript()` - JavaScript for interactivity

#### Usage

```typescript
import { generateTransactionsView } from "../views/TransactionsView";

// In your route handler
const html = generateTransactionsView(result, filters, page, sortBy, sortOrder);
res.send(html);
```

## Adding New Views

When creating new view components:

1. **Create a new .ts file** in this directory
2. **Export pure functions** that take data and return HTML strings
3. **Add comprehensive JSDoc comments** for all functions
4. **Break complex views into smaller functions** for maintainability
5. **Include TypeScript interfaces** for data structures
6. **Add utility functions** for common formatting (dates, currency, etc.)

## Best Practices

- **Separation of Concerns**: Keep business logic in services, HTML generation in views
- **Type Safety**: Use TypeScript interfaces for all data structures
- **Documentation**: Comment all functions with JSDoc
- **Security**: Always sanitize user data before rendering
- **Performance**: Generate HTML efficiently, avoid unnecessary string concatenation
- **Consistency**: Use consistent naming conventions and code structure
