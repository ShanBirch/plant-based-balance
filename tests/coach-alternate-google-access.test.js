const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const source = read('lib/supabase.js');
const start = source.indexOf('const BALANCE_ADMIN_EMAIL');
const end = source.indexOf('// Create Supabase client', start);
const helpers = vm.createContext({});
vm.runInContext(source.slice(start, end), helpers);
const ownerId = '00a6605e-8edb-4917-85ba-24a23f179059';
const alternateId = 'bd1bccd6-56b6-4975-b708-7404c910d1a2';

test('the existing Coach Shannon login and the exact verified Gmail account have coaching access', () => {
  assert.equal(helpers.isBalanceAdminEmail('ShannonRhysBirch@gmail.com', ownerId), true);
  assert.equal(helpers.isBalanceAdminEmail('ShannonRhysBirch+balance-secondary@gmail.com', alternateId), true);
  assert.equal(helpers.isBalanceAdminEmail('shannonrhysbirch@gmail.com'), false);
  assert.equal(helpers.isBalanceAdminEmail('shannonrhysbirch@gmail.com', alternateId), false);
  assert.equal(helpers.isBalanceAdminEmail('shannonbirch@cocospersonaltraining.com', ownerId), false);
  assert.equal(helpers.isBalanceAdminEmail('shannonrhysbirch+balance-secondary@gmail.com', ownerId), false);
  assert.equal(helpers.isBalanceAdminEmail('shannonrhysbirch@gmail.com', 'another-id'), false);
  assert.equal(helpers.isBalanceAdminEmail('cocospersonaltraining@gmail.com', alternateId), false);
});

test('alternate Google login resolves coaching records to the original owner', () => {
  assert.equal(helpers.getBalanceCoachOwnerId({id: alternateId, email: 'shannonrhysbirch+balance-secondary@gmail.com'}), ownerId);
  assert.equal(helpers.getBalanceCoachOwnerId({id: ownerId, email: 'shannonrhysbirch@gmail.com'}), ownerId);
  assert.equal(helpers.getBalanceCoachOwnerId({id: 'unrelated', email: 'unrelated@example.com'}), 'unrelated');
  assert.equal(helpers.getBalanceCoachOwnerId(null), null);
});

test('the coach dashboard and client preview gate pass the authenticated user ID', () => {
  assert.match(read('admin-dashboard.html'), /isBalanceAdminEmail\?\.\(user\?\.email, user\?\.id\)/);
  assert.match(read('lib/auth-guard.js'), /isBalanceAdminEmail\?\.\(user\.email, user\.id\)/);
  assert.match(read('lib/supabase.js'), /isBalanceAdminEmail\(user\?\.email, user\?\.id\)/);
});
