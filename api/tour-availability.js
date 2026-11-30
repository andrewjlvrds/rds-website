// api/tour-availability.js
// Reads tour departure dates and availability from Zoho Tours module.
// Replaces the previous Google Sheets implementation.

var zoho = require('./_zoho');
var bikes = require('./_bike-availability');

var TOUR_TYPE_TO_ID = {
  'FoSA 20': 'feast-20',
  'FoSA 21': 'feast-21',
  'FoSA 16': 'feast-16',
  'FoSA South 21': 'feast-south-21',
  'Edge 14':  'edge-14',
  'Edge 12':  'edge-12',
  'Edge 21':  'edge-21',
  'Edge 21 LWU': 'edge-21',
  'Edge 13 SWD': 'edge-13',
  'BoN':      'bon-14',
  'DDN 12':   'ddn-12',  // Desert and Dunes of Namibia, 12 days from Windhoek (Andrew 26 Oct 2026)
  'GL':       'greatlakes-24',
  'GL 14':    'greatlakes-14',
  'SST 14':   'edge-14',   // Southern Sweep retired 30 Nov 2026
  'CoC 10':   'wc-10',   // Best of the Western Cape (was Cream of the Cape, renamed 16 Oct 2026); pages use tour id wc-10
};

var TOUR_NAMES = {
  'feast-20':      'Feast of Southern Africa: 20 days',
  'feast-21':      'Feast of Southern Africa: 21 days',
  'feast-16':      'Feast of Southern Africa: 16 days',
  'feast-south-21': 'Feast of Southern Africa: Victoria Falls to Cape Town',
  'edge-14':       'Edge of Africa: 14 days',
  'edge-12':       'Edge of Africa: 12 days',
  'edge-21':       'Edge of Africa: 21 days',
  'edge-13':       'Edge of Africa: 13 days',
  'bon-14':        'Best of Namibia',
  'ddn-12':        'Desert and Dunes of Namibia',
  'greatlakes-24': 'Great Lakes & Rift Valley: 24 days',
  'greatlakes-14': 'Great Lakes & Rift Valley: 14 days',
  'sst-14':        'Edge of Africa: 14 days',
  'wc-10':         'Best of the Western Cape: 10 days',
};

var AVAILABLE_STATUSES = ['Available', 'Confirmed'];
var WAITLIST_STATUSES  = ['Waitlist'];

// WAITLIST BY TOUR (Andrew, 17 Nov 2026: "We need to set 14 April feast as
// waitlist. Nigel and wife will book."). Zoho's Tours Status picklist has no
// Waitlist value, and other systems key off Status = Confirmed, so the Zoho
// record stays Confirmed and the public site shows these departures as
// Waitlist. Bookings are still taken, with the waitlist banner on /book.
var WAITLIST_TOUR_IDS = [
  '6543704000003358963', // FoSA Apr 27, 14 Apr to 4 May 2027
];

var FETCH_FIELDS = 'Name,Status,Tour_Type,Departure_Date,End_Date,Max_Guests,Riders,Price_Rider,Price_Pillion,Upgrade_CRF1100,Upgrade_BMW,Shared_Room_Discount';

// EDGE 21 PRICE STEP (Andrew, 16 Oct 2026): Edge of Africa 21 departures from
// 1 Oct 2027 onward are priced R205,000, shared room -R15,000, BMW R1250GS
// +R24,000, BMW R1300GS +R27,000, Honda CRF1100 +R18,000. Earlier departures
// (Edge Jan 27) keep the Tour_Types 2027 figures (R190,000). Tour_Types prices
// per year only, so this is a per-departure override applied on top of it.
// Pillion left at the existing R96,000 (no new figure supplied).
// Shared discount is negative here: the booking form ADDS this field to the total.
// LAST-MINUTE OFFER (Andrew, 12 Nov 2026): Edge of Africa 21 departure 14 Jan 2027
// is 20% off the rider price and the pillion price only. Computed from the
// Tour_Types 2027 figures, never typed. Upgrades and extras stay full price.
// Removed 23 Nov 2026 (Andrew): Edge 21 14 Jan 2027 back to full price on the form.
var DEPARTURE_OFFERS = {
};

var EDGE21_STEP_FROM = '2028-01-01';
var EDGE21_STEP = {
  base_price:             '205000',
  pillion:                '96000',
  shared_room_discount:   '-15000',
  bike_upgrade_crf1100:   '18000',
  bike_upgrade_bmw1250gs: '24000',
  bike_upgrade_bmw1300gs: '27000',
};

// SEATS TAKEN (Andrew, 3 Oct 2026). A seat is taken by a Booking on the tour
// with Participant_Type "Rider" and one of the statuses below. Cancelled
// bookings, pillions and Provisional holds do not take a public seat.
// This replaces Max_Guests minus the Tours "Riders" rollup, which counts
// every Booking linked to the tour whatever its status (found 3 Oct 2026:
// Edge of Africa 5 Nov 2026 showed 1 place because a cancelled booking was
// still counted). Same rule as rds-client-ops api/_tour-data.js and
// api/capacity.js - three copies, keep in sync.
var SEAT_INCLUDE = { 'Deposit Details Sent': 1, 'Deposit Paid': 1, 'Balance Paid': 1 };

// Returns { tourRecordId: seatsTaken } or null when the Bookings read fails,
// in which case the handler falls back to the Riders rollup so the feed
// never goes dark.
async function loadSeatCounts(token, bikeRows) {
  try {
    var counts = {};
    var page = 1;
    var more = true;
    while (more && page <= 20) {
      var r = await zoho.zohoFetchV8(token,
        '/Bookings?fields=Tour,Participant_Type,Booking_Status,Motorcycle_Preference,Allocated_Bike&per_page=200&page=' + page);
      // A page with no data (error body, or a later page failing) means the
      // count would be partial and overstate free places - use the fallback.
      if (!r || !r.data) return null;
      for (var i = 0; i < r.data.length; i++) {
        var b = r.data[i];
        if (!b.Tour || !b.Tour.id) continue;
        // Bike demand (every booking that holds a bike, whatever the tour), see _bike-availability.js
        if (bikeRows) { var bd = bikes.bikeDemandFromBooking(b); if (bd) bikeRows.push(bd); }
        if (b.Participant_Type !== 'Rider') continue;
        if (!b.Booking_Status || !SEAT_INCLUDE[b.Booking_Status]) continue;
        counts[b.Tour.id] = (counts[b.Tour.id] || 0) + 1;
      }
      more = r.info && r.info.more_records;
      page++;
    }
    return counts;
  } catch (e) {
    console.error('[tour-availability] Bookings read failed, falling back to Riders rollup:', e.message);
    return null;
  }
}

// Fleet size per bike model from Zoho Vehicles, or null when the read fails
// (the form then shows every bike as before - it fails open, never blocks a booking).
async function loadFleetCapacity(token) {
  try {
    var all = [];
    var page = 1;
    var more = true;
    while (more && page <= 5) {
      var r = await zoho.zohoFetch(token, '/Vehicles?fields=Vehcile_Type,Bike_Status&per_page=200&page=' + page);
      if (!r || !r.data) return null;
      all = all.concat(r.data);
      more = r.info && r.info.more_records;
      page++;
    }
    return bikes.fleetCapacity(all);
  } catch (e) {
    console.error('[tour-availability] Vehicles read failed, bike counts off:', e.message);
    return null;
  }
}

var cache = {
  data: null,
  timestamp: 0,
  TTL: 15 * 60 * 1000 // 15 minutes
};

// Tour_Types (the canonical price list, Andrew 3 Jul 2026; reaffirmed
// 21-22 Sep 2026: "all prices must come from zoho tour types"). The WPCode
// tour-page widget (.rds-tour-prices) reads the FIRST departure for a tour
// from this feed, so the departure record's own Price_* fields leaked onto
// tour pages (found 22 Sep: /best-of-namibia/ showed the past May-2026
// departure's R134,000). From now on each departure's price fields are the
// Tour_Types set for its departure year (_27, _28 ...); the Tours record's
// figures are only a fallback when Tour_Types has no set for that year.
var TYPE_CODE_TO_ID = {
  'FoSA 21': 'feast-21',
  'FoSA South 21': 'feast-south-21',
  'FoSA 16': 'feast-16',
  'Edge 21': 'edge-21',
  'BoN':     'bon-14',
  'DDN 12':  'ddn-12',
  'SST 14':  'sst-14',
  'CoC 10':  'wc-10',
};
var TYPE_FIELDS = 'Tour_Code,Status,Price_Rider_27,Price_Pillion_27,Upgrade_CRF1100_27,Upgrade_BMW_R1250GS_27,Shared_Room_Discount_27,Price_Rider_28,Price_Pillion_28,Upgrade_CRF1100_28,Upgrade_BMW_R1250GS_28,Shared_Room_Discount_28,Price_Adventure_Track_27,Price_Adventure_Track_28,Upgrade_BMW_R1300GS,Upgrade_BMW_R1300GS1';

function n(v) { return Math.round(parseFloat(v || 0)); }

async function loadTypePrices(token) {
  var out = {}; // tourId -> { '2027': {...}, '2028': {...} }
  try {
    var r = await zoho.zohoFetch(token, '/Tour_Types?fields=' + TYPE_FIELDS + '&per_page=200');
    var types = (r && r.data) || [];
    for (var i = 0; i < types.length; i++) {
      var t = types[i];
      var id = TYPE_CODE_TO_ID[t.Tour_Code];
      if (!id || (t.Status || '') !== 'Active') continue;
      out[id] = {};
      ['27', '28'].forEach(function (yy) {
        if (!n(t['Price_Rider_' + yy])) return;
        out[id]['20' + yy] = {
          base_price:             String(n(t['Price_Rider_' + yy])),
          pillion:                String(n(t['Price_Pillion_' + yy])),
          shared_room_discount:   String(n(t['Shared_Room_Discount_' + yy])),
          bike_upgrade_crf1100:   String(n(t['Upgrade_CRF1100_' + yy])),
          bike_upgrade_bmw1250gs: String(n(t['Upgrade_BMW_R1250GS_' + yy])),
          // R1300GS: Tour_Types api names are Upgrade_BMW_R1300GS (27) and
          // Upgrade_BMW_R1300GS1 (28, sic), confirmed from Zoho field metadata 16 Nov 2026.
          bike_upgrade_bmw1300gs: String(n(t[yy === '27' ? 'Upgrade_BMW_R1300GS' : 'Upgrade_BMW_R1300GS1'])),
          adventure_track_price:  String(n(t['Price_Adventure_Track_' + yy])),
        };
      });
    }
  } catch (e) {
    console.error('[tour-availability] Tour_Types read failed, falling back to departure prices:', e.message);
  }
  return out;
}

// Zoho date YYYY-MM-DD → DD/MM/YYYY (WPCode snippet date parser expects this format)
function zohoDateToDisplay(str) {
  if (!str) return '';
  var parts = str.split('-');
  if (parts.length !== 3) return str;
  return parts[2] + '/' + parts[1] + '/' + parts[0];
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed' }); return; }

  var now = Date.now();
  if (cache.data && (now - cache.timestamp) < cache.TTL) {
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.setHeader('X-Cache', 'HIT');
    return res.status(200).json(cache.data);
  }

  try {
    var token = await zoho.getZohoToken();
    var typePrices = await loadTypePrices(token);
    var bikeDemand = [];
    var seatCounts = await loadSeatCounts(token, bikeDemand);
    // Bike counts need both a full Bookings read and the fleet list; otherwise leave them off.
    var fleetCap = seatCounts ? await loadFleetCapacity(token) : null;

    var allTours = [];
    var page = 1;
    var more = true;
    while (more && page <= 5) {
      // v8: the Riders rollup is undefined under v2 fields= (every departure
      // showed max places). See _zoho.js zohoFetchV8 note, 2026-07-11.
      // No sort_by: v8 records API only accepts id/Created_Time/Modified_Time
      // and rejects Departure_Date with INVALID_DATA (v2 silently allowed it).
      // Consumers sort by date client-side.
      var result = await zoho.zohoFetchV8(token,
        '/Tours?fields=' + FETCH_FIELDS + '&per_page=200&page=' + page
      );
      if (result && result.data) allTours = allTours.concat(result.data);
      more = result && result.info && result.info.more_records;
      page++;
    }

    var departures = [];
    var tourNamesSeen = {};
    var tourNamesList = [];
    var seenDep = {};

    for (var i = 0; i < allTours.length; i++) {
      var t = allTours[i];
      var tourType = t.Tour_Type;
      if (!tourType) continue;

      var tourId = TOUR_TYPE_TO_ID[tourType];
      if (!tourId) continue;

      var status = t.Status || '';
      var isAvailable = AVAILABLE_STATUSES.indexOf(status) !== -1;
      var isWaitlist  = WAITLIST_STATUSES.indexOf(status) !== -1
                     || WAITLIST_TOUR_IDS.indexOf(String(t.id)) !== -1;
      if (!isAvailable && !isWaitlist) continue;

      if (!t.Departure_Date) continue;

      // Past departures never appear: nothing can be booked on them, the
      // dates widget already hides them client-side, and the price widget
      // does not (22 Sep 2026: a past May-2026 BoN departure still marked
      // Available in Zoho was the first record and set the page price).
      if (t.Departure_Date < new Date().toISOString().slice(0, 10)) continue;

      // Skip duplicate departures (same tour + dates) so a stray duplicate in
      // Zoho can't double up on the website or in the booking form dropdown.
      var depKey = tourId + '|' + t.Departure_Date + '|' + (t.End_Date || '');
      if (seenDep[depKey]) continue;
      seenDep[depKey] = true;

      var tourName = TOUR_NAMES[tourId] || tourType;
      if (!tourNamesSeen[tourName]) {
        tourNamesSeen[tourName] = true;
        tourNamesList.push(tourName);
      }

      var maxGuests    = parseInt(t.Max_Guests || 12, 10);
      var ridersBooked = seatCounts ? (seatCounts[t.id] || 0) : parseInt(t.Riders || 0, 10);
      var placesAvail  = Math.max(0, maxGuests - ridersBooked);

      var depYear = String(t.Departure_Date).slice(0, 4);
      var tp = (typePrices[tourId] || {})[depYear] || null;
      var step = (tourId === 'edge-21' && t.Departure_Date >= EDGE21_STEP_FROM) ? EDGE21_STEP : null;
      // Adventure Track price always comes from Tour_Types for the departure year,
      // even where the Edge 21 step overrides the other figures (Edge 21 only).
      var trackPrice = (tourId === 'edge-21' && tp) ? (tp.adventure_track_price || '0') : null;
      if (step) tp = step;
      var offer = DEPARTURE_OFFERS[tourId + '|' + t.Departure_Date] || null;
      var basePrice = tp ? tp.base_price : String(n(t.Price_Rider));
      var pillionPrice = tp ? tp.pillion : String(n(t.Price_Pillion));
      if (offer && tp) {
        basePrice = String(Math.round(n(basePrice) * (100 - offer.percent) / 100));
        pillionPrice = String(Math.round(n(pillionPrice) * (100 - offer.percent) / 100));
      } else { offer = null; }

      departures.push({
        tour_id:                tourId,
        tour_name:              tourName,
        departure_date:         zohoDateToDisplay(t.Departure_Date),
        tour_end_date:          zohoDateToDisplay(t.End_Date),
        tour_status:            isWaitlist ? 'Waitlist' : 'Available',
        places_available:       String(placesAvail),
        // Bikes of each model still free for this departure (null = unknown, show all). See _bike-availability.js
        bikes_left:             fleetCap ? bikes.bikesLeft(t.id, allTours, bikeDemand, fleetCap) : null,
        base_price:             basePrice,
        pillion:                pillionPrice,
        shared_room_discount:   tp ? tp.shared_room_discount   : String(n(t.Shared_Room_Discount)),
        bike_upgrade_crf1100:   tp ? tp.bike_upgrade_crf1100   : String(n(t.Upgrade_CRF1100)),
        bike_upgrade_bmw1250gs: tp ? tp.bike_upgrade_bmw1250gs : String(n(t.Upgrade_BMW)),
        bike_upgrade_bmw1300gs: (tp && tourId === 'edge-21') ? (tp.bike_upgrade_bmw1300gs || '0') : '0',
        adventure_track_price:  trackPrice,
        offer_label:            offer ? offer.label : '',
        offer_percent:          offer ? offer.percent : 0,
        price_source:           step ? 'edge21_step_from_2028-01' : (tp ? 'tour_types_' + depYear : 'tours_record'),
      });
    }

    // Sort departures by departure date ascending (dd/mm/yyyy). The feed
    // previously shipped in Zoho record order, which made date widgets with a
    // display limit drop the earliest departures (found 2026-08-05: LP dates
    // block missing Mar/Apr 2027 FoSA). Server-side sort fixes every consumer,
    // including the WPCode snippet that slices without sorting.
    departures.sort(function (a, b) {
      function key(dep) {
        var p = String(dep.departure_date || '').split('/');
        if (p.length !== 3) return 0;
        return parseInt(p[2], 10) * 10000 + parseInt(p[1], 10) * 100 + parseInt(p[0], 10);
      }
      return key(a) - key(b);
    });

    var data = {
      updated:    new Date().toISOString(),
      source:     'zoho',
      price_source: 'tour_types (per departure year), tours record fallback',
      bike_buffer_days: bikes.BUFFER_DAYS,
      seat_source:  seatCounts ? 'bookings (rider; deposit details sent / deposit paid / balance paid)' : 'riders rollup (fallback)',
      tour_names: tourNamesList,
      departures: departures
    };

    cache.data = data;
    cache.timestamp = Date.now();

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.setHeader('X-Cache', 'MISS');
    return res.status(200).json(data);

  } catch (err) {
    console.error('[tour-availability] error:', err.message);
    return res.status(500).json({ error: 'Unable to load tour availability data', detail: err.message });
  }
};
