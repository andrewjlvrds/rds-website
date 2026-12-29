const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'book.html'), 'utf8');

test('booking acceptance opens the canonical tour terms without ticking the box', () => {
  const line = html.split('\n').find(row => row.includes('I have read and agree to the tour'));
  assert.ok(line);
  assert.ok(line.includes('href="https://ridedownsouth.com/terms-and-conditions/"'));
  assert.ok(line.includes('event.stopPropagation()'));
  assert.doesNotMatch(line, /\.pdf/i);
});
