/**
 * SQL Test Data Builder
 *
 * Helper utilities for creating complex test data scenarios
 * for SQL complexity testing (recursive CTEs, hierarchies, etc.)
 */

const DB_INIT_DELAY_MS = 100;

class SQLTestDataBuilder {
  constructor(dbManager) {
    this.dbManager = dbManager;
    this.nextId = {
      category: 1000,
      ruleCategory: 1000,
      budgetRule: 1000,
      account: 1000,
      transaction: 1000
    };
    this.scenarioSeq = 0;
  }

  /**
   * Gets the next available ID for a table
   * @param {string} table - Table name
   * @returns {number} Next ID
   */
  getNextId(table) {
    return this.nextId[table]++;
  }

  /**
   * Creates a hierarchical category tree
   * @param {number} levels - Number of hierarchy levels
   * @param {number} childrenPerLevel - Number of children per parent
   * @returns {Promise<Array>} Array of created category IDs
   */
  async createCategoryHierarchy(levels = 3, childrenPerLevel = 2) {
    const categories = [];

    // Create root category
    const root = await this.createCategory({
      name: 'Root Category',
      parent_id: null
    });
    categories.push({ id: root.id, name: root.name, level: 0 });

    // Create hierarchical structure
    let currentLevelCategories = [{ id: root.id, level: 0 }];

    for (let level = 1; level < levels; level++) {
      const nextLevelCategories = [];

      for (const parent of currentLevelCategories) {
        for (let childIndex = 0; childIndex < childrenPerLevel; childIndex++) {
          const childName = `Level ${level} Child ${childIndex} of ${parent.id}`;
          const childCategory = await this.createCategory({
            name: childName,
            parent_id: parent.id
          });

          categories.push({ id: childCategory.id, name: childCategory.name, level });
          nextLevelCategories.push({ id: childCategory.id, level });
        }
      }

      currentLevelCategories = nextLevelCategories;
    }

    return categories;
  }

  /**
   * Creates a simple parent-child category relationship
   * @param {string} parentName - Parent category name
   * @param {Array<string>} childNames - Array of child category names
   * @returns {Promise<Object>} Object with parent and children IDs
   */
  async createParentChildCategories(parentName, childNames) {
    const parent = await this.createCategory({
      name: parentName,
      parent_id: null
    });

    const children = [];
    for (const childName of childNames) {
      const child = await this.createCategory({
        name: childName,
        parent_id: parent.id
      });
      children.push({ id: child.id, name: child.name });
    }

    return { parentId: parent.id, parent: parent.name, children };
  }

  /**
   * Creates a category
   * @param {Object} data - Category data
   * @returns {Promise<number>} Created category ID
   */
  async createCategory(data) {
    const id = this.getNextId('category');
    const defaults = {
      id,
      name: `Test Category ${id}`,
      parent_id: null
    };

    const category = { ...defaults, ...data };

    await this.dbManager.runAsync(
      'INSERT INTO categories (id, name, parent_id) VALUES (?, ?, ?)',
      [category.id, category.name, category.parent_id]
    );

    return { id: category.id, name: category.name };
  }

  /**
   * Creates a budget rule (required for rule categories)
   * @param {Object} data - Budget rule data
   * @returns {Promise<number>} Created budget rule ID
   */
  async createBudgetRule(data) {
    const id = this.getNextId('budgetRule');
    const defaults = {
      id,
      name: `Test Budget Rule ${id}`,
      description: 'Test budget rule',
      is_active: true
    };

    const budgetRule = { ...defaults, ...data };

    await this.dbManager.runAsync(
      'INSERT INTO budget_rules (id, name, description, is_active) VALUES (?, ?, ?, ?)',
      [budgetRule.id, budgetRule.name, budgetRule.description, budgetRule.is_active]
    );

    return { id: budgetRule.id, name: budgetRule.name };
  }

  /**
   * Creates a rule category
   * @param {Object} data - Rule category data
   * @returns {Promise<number>} Created rule category ID
   */
  async createRuleCategory(data) {
    const id = this.getNextId('ruleCategory');
    const defaults = {
      id,
      budget_rule_id: null,
      name: `Test Rule ${id}`,
      percentage: 100
    };

    const ruleCategory = { ...defaults, ...data };

    // If no budget_rule_id provided, create one
    if (!ruleCategory.budget_rule_id) {
      const budgetRule = await this.createBudgetRule({
        name: `Budget Rule ${id}`
      });
      ruleCategory.budget_rule_id = budgetRule.id;
    }

    await this.dbManager.runAsync(
      'INSERT INTO rule_categories (id, budget_rule_id, name, percentage) VALUES (?, ?, ?, ?)',
      [ruleCategory.id, ruleCategory.budget_rule_id, ruleCategory.name, ruleCategory.percentage]
    );

    return { id: ruleCategory.id, name: ruleCategory.name };
  }

  /**
   * Creates a category to rule category mapping
   * @param {number} categoryId - Category ID
   * @param {number} ruleCategoryId - Rule category ID
   * @returns {Promise<void>}
   */
  async createCategoryRuleMapping(categoryId, ruleCategoryId) {
    await this.dbManager.runAsync(
      'INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (?, ?)',
      [categoryId, ruleCategoryId]
    );

    // Refresh the effective_category_mappings cache for this category
    await this.refreshCategoryMappingCache(categoryId);
  }

  /**
   * Refreshes the effective_category_mappings cache for specific categories
   * This is needed after creating/updating category_rule_mappings
   * @param {number|number[]} categoryIds - Category ID(s) to refresh
   * @returns {Promise<void>}
   */
  async refreshCategoryMappingCache(categoryIds) {
    const ids = Array.isArray(categoryIds) ? categoryIds : [categoryIds];
    if (ids.length === 0) return;

    // Find all descendant categories that need to be refreshed too
    const placeholders = ids.map(() => '?').join(',');
    const descendantResult = await this.dbManager.allAsync(
      `WITH RECURSIVE category_tree AS (
        SELECT id, parent_id FROM categories WHERE id IN (${placeholders})
        UNION ALL
        SELECT c.id, c.parent_id FROM categories c
        INNER JOIN category_tree ct ON c.parent_id = ct.id
      )
      SELECT id FROM category_tree`,
      ids
    );

    const allCategoryIds = descendantResult.map(r => r.id);
    if (allCategoryIds.length === 0) return;

    const allPlaceholders = allCategoryIds.map(() => '?').join(',');

    // Delete existing mappings for these categories
    await this.dbManager.runAsync(
      `DELETE FROM effective_category_mappings WHERE original_category_id IN (${allPlaceholders})`,
      allCategoryIds
    );

    // Rebuild mappings for affected categories
    await this.dbManager.runAsync(
      `INSERT INTO effective_category_mappings (original_category_id, mapped_rule_category_id)
      WITH RECURSIVE effective_mappings AS (
        SELECT
          c.id as original_category_id,
          c.id as category_id,
          c.parent_id,
          crm.rule_category_id as mapped_rule_id,
          0 as depth
        FROM categories c
        LEFT JOIN category_rule_mappings crm ON c.id = crm.category_id
        WHERE c.id IN (${allPlaceholders})

        UNION ALL

        SELECT
          em.original_category_id,
          p.id as category_id,
          p.parent_id,
          COALESCE(em.mapped_rule_id, crm.rule_category_id) as mapped_rule_id,
          em.depth + 1
        FROM effective_mappings em
        INNER JOIN categories p ON em.parent_id = p.id
        LEFT JOIN category_rule_mappings crm ON p.id = crm.category_id
        WHERE em.mapped_rule_id IS NULL
      )
      SELECT
        original_category_id,
        MIN(mapped_rule_id) as mapped_rule_category_id
      FROM effective_mappings
      WHERE mapped_rule_id IS NOT NULL
      GROUP BY original_category_id`,
      allCategoryIds
    );
  }

  /**
   * Creates an account
   * @param {Object} data - Account data
   * @returns {Promise<number>} Created account ID
   */
  async createAccount(data) {
    const id = this.getNextId('account');
    const defaults = {
      id,
      name: `Test Account ${id}`,
      account_type: 'cash',
      default_rule_category_id: null
    };

    const account = { ...defaults, ...data };

    await this.dbManager.runAsync(
      'INSERT INTO accounts (id, name, account_type, default_rule_category_id) VALUES (?, ?, ?, ?)',
      [account.id, account.name, account.account_type, account.default_rule_category_id]
    );

    return { id: account.id, name: account.name };
  }

  /**
   * Creates a transaction
   * @param {Object} data - Transaction data
   * @returns {Promise<number>} Created transaction ID
   */
  async createTransaction(data) {
    const defaults = {
      id: this.getNextId('transaction'),
      date: '2025-01-15',
      amount: -100.00,
      description: 'Test Transaction',
      category: 'Test Category',
      account: 'Test Account',
      rule_category_override_id: null
    };

    const transaction = { ...defaults, ...data };

    await this.dbManager.runAsync(
      `INSERT INTO transactions
       (id, date, amount, description, category, account_id, rule_category_override_id)
       VALUES (?, ?, ?, ?, ?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?)`,
      [
        transaction.id,
        transaction.date,
        transaction.amount,
        transaction.description,
        transaction.category,
        transaction.account,
        transaction.rule_category_override_id
      ]
    );

    return transaction.id;
  }

  /**
   * Creates a complete test scenario with categories, mappings, and transactions
   * @returns {Promise<Object>} Created test data references
   */
  async createCompleteScenario() {
    // Same-millisecond scenarios would collide on the unique category name index.
    const scenarioId = `${Date.now()}-${++this.scenarioSeq}`;

    // Create budget rule for all test rule categories
    const budgetRule = await this.createBudgetRule({
      name: `Test Budget Rule ${scenarioId}`,
      description: 'Budget rule for test scenarios'
    });

    // Create rule categories
    const essentialExpenses = await this.createRuleCategory({
      budget_rule_id: budgetRule.id,
      name: `Essential Expenses ${scenarioId}`,
      percentage: 50
    });

    const discretionary = await this.createRuleCategory({
      budget_rule_id: budgetRule.id,
      name: `Discretionary ${scenarioId}`,
      percentage: 30
    });

    const income = await this.createRuleCategory({
      budget_rule_id: budgetRule.id,
      name: `Income ${scenarioId}`,
      percentage: 20
    });

    // Create category hierarchy with mappings
    const groceries = await this.createCategory({
      name: `Groceries ${scenarioId}`,
      parent_id: null
    });
    await this.createCategoryRuleMapping(groceries.id, essentialExpenses.id);

    const transportation = await this.createCategory({
      name: `Transportation ${scenarioId}`,
      parent_id: null
    });
    await this.createCategoryRuleMapping(transportation.id, essentialExpenses.id);

    const gas = await this.createCategory({
      name: `Gas ${scenarioId}`,
      parent_id: transportation.id
    });
    // Gas inherits Transportation's mapping

    const entertainment = await this.createCategory({
      name: `Entertainment ${scenarioId}`,
      parent_id: null
    });
    await this.createCategoryRuleMapping(entertainment.id, discretionary.id);

    const salary = await this.createCategory({
      name: `Salary ${scenarioId}`,
      parent_id: null
    });
    await this.createCategoryRuleMapping(salary.id, income.id);

    // Create accounts
    const checking = await this.createAccount({
      name: `Checking ${scenarioId}`,
      account_type: 'cash',
      default_rule_category_id: null
    });

    const creditCard = await this.createAccount({
      name: `Credit Card ${scenarioId}`,
      account_type: 'credit',
      default_rule_category_id: discretionary.id
    });

    const savings = await this.createAccount({
      name: `Savings ${scenarioId}`,
      account_type: 'cash',
      default_rule_category_id: null
    });

    return {
      scenarioId,
      budgetRuleId: budgetRule.id,
      budgetRuleName: budgetRule.name,
      ruleCategories: {
        essentialExpensesRuleId: essentialExpenses.id,
        discretionaryRuleId: discretionary.id,
        incomeRuleId: income.id
      },
      categories: {
        groceriesCatId: groceries.id,
        groceriesName: groceries.name,
        transportationCatId: transportation.id,
        transportationName: transportation.name,
        gasCatId: gas.id,
        gasName: gas.name,
        entertainmentCatId: entertainment.id,
        entertainmentName: entertainment.name,
        salaryCatId: salary.id,
        salaryName: salary.name
      },
      accounts: {
        checkingAccountId: checking.id,
        checkingName: checking.name,
        creditCardAccountId: creditCard.id,
        creditCardName: creditCard.name,
        savingsAccountId: savings.id,
        savingsName: savings.name
      },
      ruleCategoryNames: {
        essentialExpenses: essentialExpenses.name,
        discretionary: discretionary.name,
        income: income.name
      }
    };
  }

  /**
   * Waits for database initialization
   * @returns {Promise<void>}
   */
  async waitForInit() {
    await new Promise(resolve => setTimeout(resolve, DB_INIT_DELAY_MS));
  }
}

module.exports = SQLTestDataBuilder;
