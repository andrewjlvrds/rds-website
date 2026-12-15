// GET /api/private-group?id=<Zoho Tour id> -> the private tour shown by /book?group=<id>
var zoho = require('./_zoho');
var group = require('./_private-group');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    var g = await group.loadGroup(await zoho.getZohoToken(), req.query && req.query.id);
    if (!g) return res.status(404).json({ error: 'This private booking link is not available' });
    return res.status(200).json(g);
  } catch (err) {
    console.error('[private-group]', err.message);
    return res.status(500).json({ error: 'Unable to load this booking link' });
  }
};
