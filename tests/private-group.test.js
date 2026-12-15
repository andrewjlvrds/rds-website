// Private group booking link. Zoho and fetch are faked; nothing is written or sent.
var assert = require('assert'), path = require('path');
var root = path.join(__dirname, '..');
var ID = '6543704000099999999';
var tour;
var zp = require.resolve(path.join(root, 'api/_zoho.js'));
require.cache[zp] = { id: zp, filename: zp, loaded: true, exports: {
  getZohoToken: async function () { return 't'; }, zohoFetchV8: async function () { return { data: tour ? [tour] : [] }; },
  zohoSearch: async function () { return {}; }, corsHeaders: function () { return {}; }, ZOHO_API: 'https://zoho.test'
} };
var posted = [];
global.fetch = async function (url, o) {
  if (url === 'https://zoho.test/Bookings') posted.push(JSON.parse(o.body).data[0]);
  return { status: 200, json: async function () { return { data: [{ code: 'SUCCESS', details: { id: 'B1' } }] }; } };
};
var get = require(path.join(root, 'api/private-group.js')), submit = require(path.join(root, 'api/submit-booking.js'));
function call(h, req) {
  return new Promise(function (ok) {
    var res = { code: 200, setHeader: function () {}, status: function (c) { res.code = c; return res; }, json: function (b) { ok({ code: res.code, body: b }); }, end: function () { ok({ code: res.code }); } };
    h(req, res);
  });
}
function T(o) { return Object.assign({ id: ID, Name: 'Sample Namibia Jun 97', Status: 'Provisional', Tour_Type: 'Custom', Departure_Date: '2097-06-12', End_Date: '2097-06-21', Price_Rider: 50000, Upgrade_CRF1100: null, Upgrade_BMW: null }, o); }
var rider = { email: 'a@example.com', firstName: 'A', lastName: 'B', tour: 'x', bike: 'transalp', terms: true, privateGroupId: ID, basePrice: 1, departureDate: '2097-01-01', tourEndDate: '2097-01-02', sharedRoomName: 'C D' };
(async function () {
  tour = T();
  var r = await call(get, { method: 'GET', query: { id: ID } });
  assert.strictEqual(r.body.dates, 'June 2097, dates to be confirmed');
  assert.strictEqual(r.body.departure_date, '');
  assert(JSON.stringify(r.body).indexOf('2097-06-12') === -1 && JSON.stringify(r.body).indexOf('Sample') === -1, 'no exact date or internal name leaks');
  // public tours, cancelled tours, unpriced tours and junk ids are refused
  for (var bad of [T({ Tour_Type: 'FoSA 21' }), T({ Status: 'Cancelled' }), T({ Price_Rider: null }), T({ Departure_Date: '2020-01-01' }), null]) {
    tour = bad; assert.strictEqual((await call(get, { method: 'GET', query: { id: ID } })).code, 404);
  }
  tour = T(); assert.strictEqual((await call(get, { method: 'GET', query: { id: '../Bookings' } })).code, 404);
  // provisional: linked to the tour, priced by Zoho, no dates saved
  r = await call(submit, { method: 'POST', body: Object.assign({}, rider) });
  assert.strictEqual(r.body.success, true);
  var b = posted.pop();
  assert.deepStrictEqual(b.Tour, { id: ID }); assert.strictEqual(b.Tour_Price, 50000);
  assert.strictEqual(b.Tour_start_date, null); assert.strictEqual(b.Tour_end_date, null);
  assert.strictEqual(b.Departure_Dates, 'June 2097, dates to be confirmed');
  assert.strictEqual(b.Room_Preference_2, 'Shared Twin'); assert.strictEqual(b.Roommate_Name, 'C D');
  assert.strictEqual(b.Tour_Name, 'Private Namibia tour'); assert.strictEqual(b.Participant_Type, 'Rider');
  // confirmed: the tour's own dates are used, and upgrades are priced by Zoho
  tour = T({ Status: 'Confirmed', Upgrade_CRF1100: 9000 });
  await call(submit, { method: 'POST', body: Object.assign({}, rider, { bike: 'crf1100', upgradeAmount: 1 }) });
  b = posted.pop();
  assert.strictEqual(b.Tour_start_date, '2097-06-12'); assert.strictEqual(b.Tour_end_date, '2097-06-21');
  assert.strictEqual(b.Motorcycle_Upgrade_Honda_Africa_Twin_CRF1100, 9000);
  // a closed link creates nothing
  tour = T({ Status: 'Cancelled' });
  assert.strictEqual((await call(submit, { method: 'POST', body: Object.assign({}, rider) })).code, 400);
  // the ordinary form is unchanged
  tour = null;
  await call(submit, { method: 'POST', body: { email: 'a@example.com', firstName: 'A', tour: 'Best of Namibia', tourCategory: 'bon', tourVariant: 'bon-14', departureDate: '03/08/2097', tourEndDate: '20/08/2097', basePrice: 178000, bike: 'transalp' } });
  b = posted.pop();
  assert.strictEqual(b.Tour_start_date, '2097-08-03'); assert.strictEqual(b.Tour_Price, 178000);
  assert.strictEqual(posted.length, 0);
  console.log('private-group tests pass');
})().catch(function (e) { console.error(e); process.exit(1); });
