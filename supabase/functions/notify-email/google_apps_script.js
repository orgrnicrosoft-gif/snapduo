// Paste this into https://script.google.com (signed in as orgrnicrosoft@gmail.com)
// 1. Create a New Project -> delete any starter code -> paste this code.
// 2. Click Deploy -> New deployment -> Select type: Web app.
// 3. Execute as: "Me" | Who has access: "Anyone".
// 4. Click Deploy -> Authorize permissions -> copy the Web app URL (.../exec).
// 5. Add that URL to Supabase -> Edge Functions -> Secrets as GOOGLE_SCRIPT_WEBHOOK_URL.

var DEFAULT_TO = 'aakashwankhade87@gmail.com';
// Optional: set the same value as WEBHOOK_SECRET in Supabase Secrets
var WEBHOOK_SECRET = '';

// Quick health check — open the deployed /exec URL in a browser to verify it returns JSON (not a login page)
function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, status: 'DuoSnap mail webhook is live' }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var data = JSON.parse(raw);

    if (WEBHOOK_SECRET && data.secret !== WEBHOOK_SECRET) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var to = (data.to || DEFAULT_TO || '').trim();
    var subject = (data.subject || 'DuoSnap Alert').trim();
    var body = data.text || 'Update from Mimi on DuoSnap.';

    if (!to) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'missing recipient' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    MailApp.sendEmail({
      to: to,
      subject: subject,
      body: body,
      name: 'DuoSnap',
    });

    return ContentService.createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
