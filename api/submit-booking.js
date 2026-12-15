var zoho = require("./_zoho.js");
var getZohoToken = zoho.getZohoToken;
var zohoSearch = zoho.zohoSearch;
var ZOHO_API = zoho.ZOHO_API;
var corsHeaders = zoho.corsHeaders;
var privateGroup = require("./_private-group");

// Convert DD/MM/YYYY or D/M/YYYY to YYYY-MM-DD for Zoho
function toZohoDate(s) {
  if (!s) return null;
  if (s.indexOf("/") !== -1) {
    var parts = s.split("/");
    return parts[2] + "-" + parts[1].padStart(2, "0") + "-" + parts[0].padStart(2, "0");
  }
  return s; // already YYYY-MM-DD
}

// Tour type mapping: form tour name → Zoho Tour_Type pick list value
var TOUR_TYPE_MAP = {
  "Feast of Southern Africa: 21 days": "FoSA 21",
  "Feast of Southern Africa: 16 days": "FoSA 16",
  "Feast of Southern Africa: Victoria Falls to Cape Town": "FoSA South 21",
  "Feast of Southern Africa: 15 days": "FoSA 16", // legacy label, product renamed 16-day 2026-08-19
  "Edge of Africa: 14 days": "Edge 14",
  "Edge of Africa: 12 days": "Edge 12",
  "Best of Namibia": "BoN",
  "Best of Namibia: 18 days": "BoN",
  "Desert and Dunes of Namibia": "DDN 12", // 12 days from Windhoek (Andrew 26 Oct 2026)
  "Best of Namibia: 17 days": "BoN", // legacy: 17-day form submissions (Aug-Sep 2026)
  "Best of Namibia: 15 days": "BoN", // legacy: pre-17-day form submissions
  "Best of Namibia: 14 days": "BoN", // legacy: pre-rename form submissions
  "Best of Namibia: 13 days": "BoN", // legacy: pre-rename form submissions
  "Southern Sweep: 14 days": "SST 14",
  "Cream of the Cape: 10 days": "CoC 10",
  "Best of the Western Cape: 10 days": "CoC 10",
  "Great Lakes & Rift Valley: 24 days": "GL 24",
  "Great Lakes & Rift Valley: 14 days": "GL 14",
};

// Motorcycle preference mapping: form value → Zoho Motorcycle_Preference pick list
var BIKE_MAP = {
  "crf1000": "Honda Africa Twin CRF1000",
  "transalp": "Honda Transalp 750",
  "nx500": "Honda NX500",
  "crf1100": "Honda Africa Twin CRF1100",
  "bmw1250gs": "BMW 1250GS",
  "bmw1300gs": "BMW R1300GS",
  "own": "Own Bike",
};

// Zoho single-line text fields cap at 255 chars. A rider writing a paragraph in
// any free-text box used to hard-fail the whole submission with INVALID_DATA
// (four confirmed consecutive failures, 18 Aug 2026). Never lose a booking to a
// long answer: store the capped value on the field, keep the full text, and
// write it to a Note on the record so nothing the rider typed is discarded.
var ZOHO_TEXT_MAX = 255;
function capText(overflow, label, value) {
  var v = (value == null ? "" : String(value)).trim();
  if (v.length <= ZOHO_TEXT_MAX) return v;
  overflow.push({ label: label, text: v });
  return v.substring(0, ZOHO_TEXT_MAX - 3) + "...";
}

module.exports = async function handler(req, res) {
  // CORS
  var headers = corsHeaders();
  for (var key in headers) {
    res.setHeader(key, headers[key]);
  }
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    var body = req.body;
    if (!body || !body.email || !body.tour) {
      return res.status(400).json({ error: "Missing required fields" });
    }
    // 1-Day rides are booked through /api/submit-day-booking (live pricing, one record per rider).
    // Refuse them here so a stale page can never create a single-rider record.
    if (body.tourCategory === "oneday") {
      return res.status(410).json({ error: "Please reload ridedownsouth.com/book and choose the 1-Day Tour again, or email ride@ridedownsouth.com" });
    }
    // Departure date is only collected by the form for FULL tours. The 1-Day,
    // "one of the other tours" and Custom categories never collect one, so a
    // blanket departureDate requirement rejected every one of those
    // submissions with "Missing required fields" (fixed 2026-08-18).
    var FULL_TOUR_CATEGORIES = { feast: 1, feastsouth: 1, edge21: 1, edge14: 1, sst: 1, coc: 1, bon: 1 };
    if (FULL_TOUR_CATEGORIES[body.tourCategory] && !body.departureDate) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // testMode (secret-gated): TEST-prefixed name, no guest email, notification subject prefixed TEST
    var testMode = !!(body.testMode && process.env.DAY_BRIDGE_KEY && body.secret === process.env.DAY_BRIDGE_KEY);

    var token = await getZohoToken();

    // Private group link (/book?group=<Tour id>): tour, dates and prices are taken
    // from the Tour record here, never from the browser.
    var group = null;
    if (body.privateGroupId) {
      group = await privateGroup.loadGroup(token, body.privateGroupId);
      if (!group) {
        return res.status(400).json({ error: "This booking link is no longer available. Please email ride@ridedownsouth.com" });
      }
      body.tour = group.name;
      body.tourVariant = "";
      body.departureDate = group.departure_date;
      body.tourEndDate = group.end_date;
      body.basePrice = group.base_price;
      body.upgradeAmount = body.bike === "crf1100" ? group.upgrade_crf1100 : (body.bike === "bmw1250gs" ? group.upgrade_bmw1250gs : 0);
      body.roomType = "Shared Twin";
      body.participantType = "Rider";
      body.sharedRoomDiscount = 0;
      body.addPillion = "No";
      body.pillionAmount = 0;
      body.trackPrice = 0;
      body.offerLabel = "";
    }

    // ── 1. Search Tours module for matching tour record ──
    // Map tour variant to Zoho Tour_Type
    var VARIANT_TYPE_MAP = {
      "feast-21": "FoSA 21",
      "feast-south-21": "FoSA South 21",
      "feast-16": "FoSA 21",
      "feast-15": "FoSA 21", // legacy id; 16-day hop-off rides the FoSA 21 departure
      "feast-20": "FoSA 20",
      "edge-21": "Edge 21",
      "edge-14": "Edge 14",
      "sst-14": "SST 14",
      "wc-10": "CoC 10",
      "edge-13": "Edge 13 SWD",   // legacy: pre-rename form submissions
      "edge-12": "Edge 12",
      "bon-14": "BoN",
      "ddn-12": "DDN 12",
      "bon-13": "BoN"  // legacy: pre-rename form submissions
    };
    var tourType = VARIANT_TYPE_MAP[body.tourVariant] || TOUR_TYPE_MAP[body.tour] || "";
    var tourRecordId = group ? group.id : null;

    if (!group && tourType && body.departureDate) {
      var depDate = toZohoDate(body.departureDate);
      try {
        var tourSearchResp = await zohoSearch(
          token,
          "Tours",
          "((Tour_Type:equals:" + tourType + ") and (Departure_Date:equals:" + depDate + "))"
        );
        if (tourSearchResp && tourSearchResp.data && tourSearchResp.data.length > 0) {
          tourRecordId = tourSearchResp.data[0].id;
        }
      } catch (e) {
        console.error("Tour search failed:", e.message);
        // Non-fatal — booking still created without tour link
      }
    }

    // ── 2. Build the Booking record ──
    var bikeKey = body.bike || "";
    var isUpgradeCRF = bikeKey === "crf1100";
    // R1300GS shares the BMW upgrade fields (no separate Zoho amount field): same
    // convention as existing R1300GS bookings (Motorcycle_Upgrade_BMW_1250GS + BMW1250_Upgrade Yes).
    var isUpgradeBMW = bikeKey === "bmw1250gs" || bikeKey === "bmw1300gs";
    var hasRoommate = body.sharedRoomName && body.sharedRoomName.trim() !== "";
    var hasPillion = body.addPillion === "Yes";
    // Second person in the support vehicle, not on the bike (Andrew, 10 Dec 2026):
    // same price as a pillion, written to Support_Car_Passenger instead of Pillion1.
    var isSupportCar = hasPillion && body.passengerMode === "support";

    var overflow = [];

    // Edge 21 Adventure Track + departure offers: no Bookings field exists for these,
    // so they are written to Booking_Notes, and the track price is added into
    // Tour_Price so the stored total matches the total the form showed.
    var trackPrice = parseFloat(body.trackPrice) || 0;
    var hasTrack = body.track === "adventure" && trackPrice > 0;
    var extraNotes = [];
    if (hasTrack) {
      extraNotes.push("Adventure Track selected (+ZAR " + trackPrice + ", bike upgrade charged separately)");
    }
    if (body.offerLabel) extraNotes.push(String(body.offerLabel).substring(0, 80) + " applied to rider/pillion price");
    var notesText = [String(body.customDescription || "").trim()].concat(extraNotes).filter(function (x) { return x; }).join("\n");

    var bookingName = (body.firstName || "").trim() + " " + (body.lastName || "").trim();
    // Add tour short code and date to make it unique
    var shortTour = tourType || body.tour.substring(0, 10);
    var zohoDate = toZohoDate(body.departureDate) || "";
    var shortDate = zohoDate ? (zohoDate.substring(5, 7) + "/" + zohoDate.substring(2, 4)) : (group ? "dates TBC" : "enquiry");
    var ts = Date.now().toString(36);
    bookingName = bookingName + " - " + shortTour + " " + shortDate + " " + ts;
    if (testMode) bookingName = "TEST " + bookingName;

    var record = {
      Name: bookingName,
      First_Name: (body.firstName || "").trim(),
      Last_Name: (body.lastName || "").trim(),
      Email: (body.email || "").trim(),
      Phone_1: (body.phone || "").trim(),
      Nationality1: body.country || "",

      // Tour fields
      Which_Tour: capText(overflow, "Which tour", body.tour),
      Tour_Name: body.tour || "",
      // Free-text intent from 1-Day / "other tours" / Custom rows (empty for full tours)
      Booking_Notes: capText(overflow, "What they asked for", notesText),
      Departure_Dates: body.departureDate || (group ? group.dates : ""),
      Tour_start_date: toZohoDate(body.departureDate),
      Tour_end_date: toZohoDate(body.tourEndDate),

      // Room
      Are_you_sharing_a_room: hasRoommate ? "Yes" : "No",
      Roommate_Name: hasRoommate ? capText(overflow, "Roommate name", body.sharedRoomName) : "",
      Room_Preference_2: body.roomType || "Single",

      // Pillion
      Pillion: isSupportCar ? "Support vehicle" : (hasPillion ? "Yes" : "No"),

      // Motorcycle
      CRF1100_Upgrade: isUpgradeCRF ? "Yes" : "No",
      BMW1250_Upgrade: isUpgradeBMW ? "Yes" : "No",

      // Pricing
      Tour_Price: (parseFloat(body.basePrice) || 0) + (hasTrack ? trackPrice : 0),
      Shared_Room_Discount: Math.abs(parseFloat(body.sharedRoomDiscount) || 0),
      Bike_Upgrade_Notes: isUpgradeCRF ? "CRF1100" : (isUpgradeBMW ? (bikeKey === "bmw1300gs" ? "BMW R1300GS" : "BMW 1250GS") : ""),
      Pillion1: isSupportCar ? 0 : (parseFloat(body.pillionAmount) || 0),

      // Riding experience
      How_many_years_riding: body.yearsRiding || "",
      Bike_and_Gear_Notes: capText(overflow, "Bike and gear experience", body.bikeExperience),
      Previous_Adventure_Riding_Experience: capText(overflow, "Previous adventure riding", body.previousTours),
      Tar_Roads_Experience: body.onroad || "",
      Gravel_Roads_Experience: body.offroad || "",
      Do_you_have_a_bike_licence: body.licence ? "Yes" : "No",
      // NOTE: Zoho's api_name carries a typo ("limitiations"). Writing the
      // correctly-spelled name silently discarded every rider's medical answer.
      Any_physical_or_medical_limitiations: capText(overflow, "Physical or medical limitations", body.medical),
      Anything_else_we_should_know: capText(overflow, "Anything else we should know", body.anythingElse),

      // Attribution
      How_did_you_find_out_about_RDS: capText(overflow, "How they found RDS", body.referral),

      // T&Cs
      Waiver_Signed: body.terms === true,
      T_s_and_C_s_checked: body.terms ? "Yes" : "No",

      // Participant type — use form value directly if provided, otherwise infer
      Participant_Type: body.participantType || (hasPillion ? "Rider + Pillion" : "Rider"),

      // Auto-set
      Booking_Date: new Date().toISOString().split("T")[0],
      Booking_Status: "New Booking",
    };

    // Picklists reject empty strings — only set when we have a real value
    if (BIKE_MAP[bikeKey]) {
      record.Motorcycle_Preference = BIKE_MAP[bikeKey];
    }

    // Link to Tour record if found
    if (tourRecordId) {
      record.Tour = { id: tourRecordId };
    }

    // Set pillion amount
    if (hasPillion && body.pillionAmount) {
      if (isSupportCar) record.Support_Car_Passenger = parseFloat(body.pillionAmount) || 0;
      else record.Pillion1 = parseFloat(body.pillionAmount) || 0;
    }

    // Set motorcycle upgrade amounts
    if (isUpgradeCRF && body.upgradeAmount) {
      record.Motorcycle_Upgrade_Honda_Africa_Twin_CRF1100 = parseFloat(body.upgradeAmount) || 0;
    }
    if (isUpgradeBMW && body.upgradeAmount) {
      record.Motorcycle_Upgrade_BMW_1250GS = parseFloat(body.upgradeAmount) || 0;
    }

    // ── 3. Create the Booking in Zoho ──
    var createResp = await fetch(ZOHO_API + "/Bookings", {
      method: "POST",
      headers: {
        "Authorization": "Zoho-oauthtoken " + token,
        "Content-Type": "application/json",
      },
      // trigger:[] — the Zoho-native "Booking form confirmation" workflow (signed Darren, template
      // 6543704000008627511) no longer fires for form bookings; rds-client-ops api/booking-ack.js
      // sends the repo-stored acknowledgement + the internal New Tour Booking notification instead
      // (Andrew, 11 Sep 2026: emails live in the repo, not in Zoho).
      body: JSON.stringify({ data: [record], trigger: [] }),
    });
    var createResult = await createResp.json();

    if (!createResult.data || !createResult.data[0] || createResult.data[0].code !== "SUCCESS") {
      console.error("Booking creation failed:", JSON.stringify(createResult));
      return res.status(500).json({
        error: "Booking creation failed",
        detail: createResult.data ? createResult.data[0] : createResult,
      });
    }

    var bookingId = createResult.data[0].details.id;

    // ── 3b. Preserve any answer that had to be capped ──
    if (overflow.length > 0) {
      try {
        var noteBody = "The rider's full answers, as typed. Zoho caps these fields at "
          + ZOHO_TEXT_MAX + " characters, so the record above shows a shortened version.\n\n"
          + overflow.map(function (o) { return o.label + ":\n" + o.text; }).join("\n\n");
        // ZOHO_API is the v2 base, which requires the flat Parent_Id + se_module
        // shape. The v8 nested { id, module } form is rejected here with
        // MANDATORY_NOT_FOUND $se_module — verified live 18 Aug 2026.
        var noteResp = await fetch(ZOHO_API + "/Notes", {
          method: "POST",
          headers: {
            "Authorization": "Zoho-oauthtoken " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            data: [{
              Note_Title: "Full booking form answers (long text)",
              Note_Content: noteBody.substring(0, 30000),
              Parent_Id: bookingId,
              se_module: "Bookings",
            }],
          }),
        });
        var noteResult = await noteResp.json();
        if (!noteResult.data || noteResult.data[0].code !== "SUCCESS") {
          console.error("Overflow note rejected:", JSON.stringify(noteResult));
        }
      } catch (e) {
        // Non-fatal — the booking exists; only the verbatim overflow copy is at risk
        console.error("Overflow note failed:", e.message);
      }
    }

    // ── 4. Lead source attribution — search Contacts/Leads by email ──
    try {
      var email = (body.email || "").trim();
      if (email) {
        var contactSearch = await zohoSearch(token, "Contacts", "(Email:equals:" + email + ")");
        var leadSource = null;

        if (contactSearch.data && contactSearch.data.length > 0) {
          leadSource = contactSearch.data[0].Lead_Source;
        } else {
          // Try Leads module
          var leadSearch = await zohoSearch(token, "Leads", "(Email:equals:" + email + ")");
          if (leadSearch.data && leadSearch.data.length > 0) {
            leadSource = leadSearch.data[0].Lead_Source;
          }
        }

        if (leadSource) {
          // PATCH the booking with the lead source
          await fetch(ZOHO_API + "/Bookings/" + bookingId, {
            method: "PUT",
            headers: {
              "Authorization": "Zoho-oauthtoken " + token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              data: [{ id: bookingId, Lead_Source: leadSource }],
            }),
          });
        }
      }
    } catch (e) {
      // Non-fatal — booking is already created
      console.error("Lead source lookup failed:", e.message);
    }

    // ── 4b. Acknowledgement + internal notification via rds-client-ops (repo-stored template) ──
    var ack = null;
    try {
      if (process.env.DAY_BRIDGE_KEY) {
        var ar = await fetch("https://rds-client-ops.vercel.app/api/booking-ack", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.DAY_BRIDGE_KEY }, body: JSON.stringify({ bookingId: bookingId, testMode: testMode }) });
        ack = { status: ar.status, result: await ar.json().catch(function () { return {}; }) };
      } else { ack = { error: "DAY_BRIDGE_KEY missing" }; }
    } catch (e) { ack = { error: e.message }; console.error("booking-ack bridge failed:", e.message); }

    // ── 5. Return success ──
    return res.status(200).json({
      success: true,
      bookingId: bookingId,
      tourLinked: !!tourRecordId,
      truncatedFields: overflow.length,
      ack: ack,
    });

  } catch (err) {
    console.error("Submit booking error:", err.message, err.stack);
    return res.status(500).json({
      error: "Something went wrong. Please email ride@ridedownsouth.com",
      detail: err.message,
    });
  }
}


