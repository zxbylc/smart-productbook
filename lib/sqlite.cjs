'use strict';
const { DatabaseSync } = require('node:sqlite');

// The web service only needs a small synchronous subset of the SQLite API.
module.exports = class LocalDatabase extends DatabaseSync {
  pragma(statement) {
    return this.prepare('PRAGMA ' + statement).all();
  }
  transaction(callback) {
    return (...args) => {
      this.exec('SAVEPOINT local_transaction');
      try {
        const value = callback(...args);
        this.exec('RELEASE local_transaction');
        return value;
      } catch (error) {
        this.exec('ROLLBACK TO local_transaction; RELEASE local_transaction');
        throw error;
      }
    };
  }
};
