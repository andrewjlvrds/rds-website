// api/_private-group.js
// Private group bookings (Andrew, 15 Dec 2026).
// /book?group=<Zoho Tour record id> opens the normal booking form locked to one
// private tour. Everything shown comes from that Tour record, so a new private
// group needs only a Tour record, no code change.
//
// Only Tours with Tour_Type "Custom" are ever served, so the public departures
// cannot be reached this way. Until the Tour is Confirmed the exact dates are
// not returned: the form shows the month and "dates to be confirmed", and the
// booking is saved without start and end dates so no guest email can state
// dates that may still move.
var zoho = require('./_zoho');

// Reserved is closed to new riders but open to the group it is reserved for (Andrew, 30 Dec 2026).
var OPEN = { 'Provisional': 1, 'Confirmed': 1, 'Reserved': 1, 'Available': 1 };
var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
var PLACES = ['Namibia', 'Botswana', 'South Africa', 'Zimbabwe', 'Zambia', 'Lesotho'];

function n(v) { var x = parseFloat(v); return isNaN(x) ? 0 : x; }
function longDate(iso) { var p = iso.split('-'); return parseInt(p[2], 10) + ' ' + MONTHS[parseInt(p[1], 10) - 1] + ' ' + p[0]; }

// Pure: Zoho Tour record -> what the form may show, or null when not bookable.
function shapeGroup(t) {
  if (!t || t.Tour_Type !== 'Custom' || !OPEN[t.Status]) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t.Departure_Date || ''))) return null;
  if (!(n(t.Price_Rider) > 0)) return null;
  if (t.Departure_Date < new Date().toISOString().slice(0, 10)) return null;
  var confirmed = t.Status !== 'Provisional' && !!t.End_Date;
  var ym = t.Departure_Date.split('-');
  var month = MONTHS[parseInt(ym[1], 10) - 1] + ' ' + ym[0];
  var place = PLACES.filter(function (p) { return String(t.Name || '').toLowerCase().indexOf(p.toLowerCase()) !== -1; })[0];
  return {
    id: String(t.id),
    name: 'Private ' + (place ? place + ' ' : '') + 'tour',
    dates: confirmed ? longDate(t.Departure_Date) + ' – ' + longDate(t.End_Date) : month + ', dates to be confirmed',
    dates_confirmed: confirmed,
    departure_date: confirmed ? t.Departure_Date : '',
    end_date: confirmed ? t.End_Date : '',
    base_price: Math.round(n(t.Price_Rider)),
    upgrade_crf1100: Math.round(n(t.Upgrade_CRF1100)),
    upgrade_bmw1250gs: Math.round(n(t.Upgrade_BMW))
  };
}

async function loadGroup(token, id) {
  if (!/^\d{15,22}$/.test(String(id || ''))) return null;
  var r = await zoho.zohoFetchV8(token, '/Tours/' + id + '?fields=Name,Status,Tour_Type,Departure_Date,End_Date,Price_Rider,Upgrade_CRF1100,Upgrade_BMW');
  return shapeGroup(r && r.data && r.data[0]);
}

module.exports = { shapeGroup: shapeGroup, loadGroup: loadGroup };
