const { expect } = require('chai');
const { sqliteErrorCode } = require('../dist/utils/sqliteErrors');

describe('sqliteErrorCode()', () => {
  it('returns the code a SQLite constraint error carries', () => {
    expect(sqliteErrorCode({ code: 'SQLITE_CONSTRAINT_UNIQUE' })).to.equal(
      'SQLITE_CONSTRAINT_UNIQUE'
    );
  });

  it('returns undefined for errors without a code', () => {
    expect(sqliteErrorCode(new Error('boom'))).to.be.undefined;
    expect(sqliteErrorCode(null)).to.be.undefined;
    expect(sqliteErrorCode('SQLITE_CONSTRAINT_UNIQUE')).to.be.undefined;
  });
});
