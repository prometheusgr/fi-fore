/**
 * TransactionRepository - Complex SQL Integration Tests
 *
 * Tests for complex SQL queries including:
 * - Recursive CTE (effective_mappings)
 * - Multi-level JOIN operations
 * - Rule category priority resolution
 * - Category hierarchy traversal
 *
 * Related: SQL_TESTING_STRATEGY.md - Test Cases TC-1 through TC-7
 */

const { expect } = require('chai');
const { DatabaseManager } = require('../../dist/database/DatabaseManager');
const { TransactionRepository } = require('../../dist/repositories/TransactionRepository');
const SQLTestDataBuilder = require('../helpers/sqlTestData');

// Same-millisecond names collide on the unique category name index.
let nameSeq = 0;
const uniqueName = (prefix) => `${prefix}${++nameSeq}`;

describe('TransactionRepository - Complex SQL Tests', () => {
  let dbManager;
  let testDbPath;
  let transactionRepo;
  let testDataBuilder;

  before(async function () {
    this.timeout(10000);
    testDbPath = `test/data/test-complex-transaction-${Date.now()}.sqlite`;
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    transactionRepo = new TransactionRepository(dbManager);
    testDataBuilder = new SQLTestDataBuilder(dbManager);

    // Wait for database to initialize
    await testDataBuilder.waitForInit();
  });

  after(async () => {
    await dbManager.close();
    // Test database cleanup handled by DatabaseManager
  });

  describe('Rule Category Priority Resolution (TC-1 to TC-4)', () => {
    let testData;

    beforeEach(async function () {
      this.timeout(5000);
      // Create complete test scenario
      testData = await testDataBuilder.createCompleteScenario();
    });

    it('TC-1: should use transaction override (Priority 1)', async () => {
      // Arrange - Create transaction with rule_category_override_id
      const overrideRuleId = testData.ruleCategories.discretionaryRuleId;

      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-15',
        amount: -50.00,
        description: 'Coffee with override',
        category: testData.categories.groceriesName,
        account: testData.accounts.checkingName,
        rule_category_override_id: overrideRuleId // Override to Discretionary
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 100,
        offset: 0
      });

      // Assert
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.effective_rule_category_id).to.equal(overrideRuleId);
      expect(transaction.effective_rule_category_name).to.equal(testData.ruleCategoryNames.discretionary);
    });

    it('TC-2: should use account default (Priority 2)', async () => {
      // Arrange - Create transaction with account default but no override
      const accountDefaultRuleId = testData.ruleCategories.discretionaryRuleId;

      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-16',
        amount: -75.00,
        description: 'Restaurant on credit card',
        category: testData.categories.entertainmentName,
        account: testData.accounts.creditCardName,
        rule_category_override_id: null // No override
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 100,
        offset: 0
      });

      // Assert
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.effective_rule_category_id).to.equal(accountDefaultRuleId);
      expect(transaction.effective_rule_category_name).to.equal(testData.ruleCategoryNames.discretionary);
    });

    it('TC-3: should use category mapping (Priority 3)', async () => {
      // Arrange - Create transaction with only category mapping
      const essentialExpensesRuleId = testData.ruleCategories.essentialExpensesRuleId;

      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-17',
        amount: -120.00,
        description: 'Whole Foods',
        category: testData.categories.groceriesName,
        account: testData.accounts.checkingName,
        rule_category_override_id: null // No override
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 100,
        offset: 0
      });

      // Assert
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.effective_rule_category_id).to.equal(essentialExpensesRuleId);
      expect(transaction.effective_rule_category_name).to.equal(testData.ruleCategoryNames.essentialExpenses);
    });

    it('TC-4: should return NULL for transaction with no rule category', async () => {
      // Arrange - Create uncategorized transaction
      await testDataBuilder.createCategory({
        name: 'Miscellaneous',
        parent_id: null
      });
      // No category_rule_mapping created for this category

      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-18',
        amount: -25.00,
        description: 'Random purchase',
        category: 'Miscellaneous',
        account: 'Checking', // No default rule category
        rule_category_override_id: null // No override
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        
        limit: 100,
        offset: 0
      });

      // Assert
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.effective_rule_category_id).to.be.null;
      expect(transaction.effective_rule_category_name).to.be.null;
    });
  });

  describe('Category Hierarchy Traversal (TC-5 to TC-6)', () => {
    it('TC-5: should traverse deep category hierarchy (5 levels)', async function () {
      this.timeout(5000);

      // Arrange - Create 5-level hierarchy
      const categories = await testDataBuilder.createCategoryHierarchy(5, 2);

      // Create rule category
      const ruleId = await testDataBuilder.createRuleCategory({
        name: 'Deep Rule',
        type: 'expense'
      });

      // Map only the root category
      const rootCategory = categories.find(c => c.level === 0);
      await testDataBuilder.createCategoryRuleMapping(rootCategory.id, ruleId.id);

      // Create account
      const account = await testDataBuilder.createAccount({
        name: 'Test Account',
        account_type: 'cash',
        default_rule_category_id: null
      });

      // Create transaction with leaf category (level 4)
      const leafCategory = categories.find(c => c.level === 4);
      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-19',
        amount: -100.00,
        description: 'Deep hierarchy test',
        category: leafCategory.name,
        account: account.name,
        rule_category_override_id: null
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',

        limit: 100,
        offset: 0
      });

      // Assert - Should traverse up to root and find the mapping
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.effective_rule_category_id).to.equal(ruleId.id);
      expect(transaction.effective_rule_category_name).to.equal('Deep Rule');
    });

    it('TC-6: should inherit parent category mapping', async function () {
      this.timeout(5000);

      // Arrange - Create parent-child categories
      const hierarchy = await testDataBuilder.createParentChildCategories(
        'Commuting',
        ['Gas', 'Public Transit', 'Parking']
      );

      // Create rule category and map to parent
      const ruleId = await testDataBuilder.createRuleCategory({
        name: 'Commuting Expenses',
        type: 'expense'
      });
      await testDataBuilder.createCategoryRuleMapping(hierarchy.parentId, ruleId.id);

      // Create account
      const account = await testDataBuilder.createAccount({
        name: 'Checking',
        account_type: 'cash',
        default_rule_category_id: null
      });

      // Create transaction with child category (no direct mapping)
      const gasCategory = hierarchy.children.find(c => c.name === 'Gas');
      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-20',
        amount: -45.00,
        description: 'Gas station',
        category: gasCategory.name,
        account: account.name,
        rule_category_override_id: null
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',

        limit: 100,
        offset: 0
      });

      // Assert - Should inherit parent's mapping
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.effective_rule_category_id).to.equal(ruleId.id);
      expect(transaction.effective_rule_category_name).to.equal('Commuting Expenses');
    });

    it('should use child mapping when both parent and child have mappings', async function () {
      this.timeout(5000);

      // Arrange - Create parent-child categories
      // Name must miss the starter categories (#757), which already hold Entertainment and Online Services.
      const hierarchy = await testDataBuilder.createParentChildCategories(
        'Zzz Entertainment',
        ['Zzz Streaming Services']
      );

      // Create two rule categories
      const discretionaryRule = await testDataBuilder.createRuleCategory({
        name: 'Discretionary',
        type: 'expense'
      });

      const fixedExpensesRule = await testDataBuilder.createRuleCategory({
        name: 'Fixed Expenses',
        type: 'expense'
      });

      // Map parent to Discretionary
      await testDataBuilder.createCategoryRuleMapping(hierarchy.parentId, discretionaryRule.id);

      // Map child to Fixed Expenses (override)
      const streamingChild = hierarchy.children.find(c => c.name === 'Zzz Streaming Services');
      await testDataBuilder.createCategoryRuleMapping(streamingChild.id, fixedExpensesRule.id);

      // Create account
      const account = await testDataBuilder.createAccount({
        name: 'Credit Card',
        account_type: 'credit',
        default_rule_category_id: null
      });

      // Create transaction with child category
      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-21',
        amount: -14.99,
        description: 'Netflix subscription',
        category: streamingChild.name,
        account: account.name,
        rule_category_override_id: null
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',

        limit: 100,
        offset: 0
      });

      // Assert - Should use child's direct mapping, not parent's
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.effective_rule_category_id).to.equal(fixedExpensesRule.id);
      expect(transaction.effective_rule_category_name).to.equal('Fixed Expenses');
    });
  });

  describe('Account Matching and Edge Cases (TC-7)', () => {
    let ruleId;
    let categoryId;
    let categoryName;

    beforeEach(async () => {
      // Create rule category
      const rule = await testDataBuilder.createRuleCategory({
        name: uniqueName("TestRule"),
        percentage: 100
      });
      ruleId = rule.id;

      // Create category with mapping
      const category = await testDataBuilder.createCategory({
        name: uniqueName("TestCategory"),
        parent_id: null
      });
      categoryId = category.id;
      categoryName = category.name;
      await testDataBuilder.createCategoryRuleMapping(categoryId, ruleId);
    });

    it('TC-7a: should match account name with leading/trailing whitespace', async () => {
      // Arrange - Create account with exact name
      const savingsAccount = await testDataBuilder.createAccount({
        name: uniqueName("Savings"),
        account_type: 'cash',
        default_rule_category_id: null
      });

      // Create transaction with whitespace in account name
      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-22',
        amount: -100.00,
        description: 'Test whitespace',
        category: categoryName,
        account: `  ${savingsAccount.name}  `, // Whitespace around account name
        rule_category_override_id: null
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        
        limit: 100,
        offset: 0
      });

      // Assert - Should match using LOWER(TRIM())
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.account_type).to.equal('cash');
    });

    it('TC-7b: should match account name case-insensitively', async () => {
      // Arrange - Create account with mixed case
      const uniqueAccountName = uniqueName("CaseTest");
      await testDataBuilder.createAccount({
        name: uniqueAccountName,
        account_type: 'cash',
        default_rule_category_id: null
      });

      const uniqueCategoryName = uniqueName("TestCat");
      await testDataBuilder.createCategory({
        name: uniqueCategoryName,
        parent_id: null
      });

      // Create transaction with different case
      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-23',
        amount: -50.00,
        description: 'Test case sensitivity',
        category: uniqueCategoryName,
        account: uniqueAccountName.toUpperCase(), // All uppercase
        rule_category_override_id: null
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 100,
        offset: 0
      });

      // Assert - Should match using LOWER()
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.account_type).to.equal('cash');
    });

    it('should handle transaction with non-existent account', async () => {
      // Arrange - Create transaction with account that doesn't exist in accounts table
      const transactionId = await testDataBuilder.createTransaction({
        date: '2025-01-24',
        amount: -30.00,
        description: 'Unknown account',
        category: categoryName,
        account: 'Non-Existent Account',
        rule_category_override_id: null
      });

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',

        limit: 100,
        offset: 0
      });

      // Assert - Should still return transaction, but account fields should be undefined
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      expect(transaction.account_type).to.be.undefined;
      expect(transaction.account_default_rule_category_id).to.be.undefined;
    });
  });

  describe('Pagination and Sorting', () => {
    beforeEach(async function () {
      this.timeout(5000);

      // Create test data
      await testDataBuilder.createCompleteScenario();

      // Create multiple transactions
      for (let i = 1; i <= 25; i++) {
        await testDataBuilder.createTransaction({
          date: `2025-01-${String(i).padStart(2, '0')}`,
          amount: -i * 10,
          description: `Transaction ${i}`,
          category: 'Groceries',
          account: 'Checking',
          rule_category_override_id: null
        });
      }
    });

    it('should respect pagination limits', async () => {
      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        
        limit: 10,
        offset: 0
      });

      // Assert
      expect(transactions).to.have.length(10);
      // Pagination limit applied
    });

    it('should handle page offsets correctly', async () => {
      // Act - Get page 1
      const page1 = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 10,
        offset: 0
      });

      // Act - Get page 2
      const page2 = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 10,
        offset: 10
      });

      // Assert - Pages should have different transactions
      const page1Ids = page1.map(t => t.id);
      const page2Ids = page2.map(t => t.id);

      expect(page1Ids).to.not.have.members(page2Ids);
    });

    it('should sort by date descending', async () => {
      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        
        limit: 100,
        offset: 0
      });

      // Assert
      const dates = transactions.map(t => t.date);
      const sortedDates = [...dates].sort().reverse();
      expect(dates).to.deep.equal(sortedDates);
    });

    it('should sort by amount ascending', async () => {
      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'amount',
        sortOrder: 'ASC',
        limit: 100,
        offset: 0
      });

      // Assert
      const amounts = transactions.map(t => t.amount);
      const sortedAmounts = [...amounts].sort((a, b) => a - b);
      expect(amounts).to.deep.equal(sortedAmounts);
    });
  });

  describe('Edge Cases and NULL Handling', () => {
    it('should handle empty result set', async () => {
      // Act - Query with filter that matches nothing
      const transactions = await transactionRepo.getAllTransactions({
        filters: {
          dateFrom: '2099-01-01',
          dateTo: '2099-12-31'
        },
        sortBy: 'date',
        sortOrder: 'DESC',
        
        limit: 100,
        offset: 0
      });

      // Assert
      expect(transactions).to.be.an('array').that.is.empty;
      // Empty result set
    });

    it('should handle NULL category', async () => {
      // Arrange - Create transaction with NULL category
      const uniqueAccountName = uniqueName("NullCatAccount");
      await testDataBuilder.createAccount({
        name: uniqueAccountName,
        account_type: 'cash',
        default_rule_category_id: null
      });

      const transactionId = testDataBuilder.getNextId('transaction');
      await dbManager.runAsync(
        `INSERT INTO transactions
         (id, date, amount, description, category, account_id, rule_category_override_id)
         VALUES (?, ?, ?, ?, ?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?)`,
        [transactionId, '2025-01-25', -50.00, 'No category', null, uniqueAccountName, null]
      );

      // Act
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 100,
        offset: 0
      });

      // Assert
      const transaction = transactions.find(t => t.id === transactionId);
      expect(transaction).to.exist;
      // Note: Repository maps null category to "Uncategorized"
      expect(transaction.category).to.equal('Uncategorized');
      expect(transaction.effective_rule_category_id).to.be.null;
    });

    it('should handle large offset pagination', async () => {
      // Act - Request page beyond available data
      const transactions = await transactionRepo.getAllTransactions({
        filters: {},
        sortBy: 'date',
        sortOrder: 'DESC',
        limit: 10,
        offset: 999999
      });

      // Assert - Should return empty results, not error
      expect(transactions).to.be.an('array');
      // Large offset handled
    });
  });
});
