export function campaignLinks(message) {
  const links = new Set();
  for (const raw of message.match(/https?:\/\/[^\s<>"״]+/gi) || []) {
    try {
      const url = new URL(raw.replace(/[),.!?;]+$/, ''));
      if (!/^(www\.)?manovino\.co\.il$/.test(url.host) || url.username || url.password) continue;
      // Only public landing pages. Never forward user-supplied origins or query strings.
      if (!/^\/[a-z0-9_-]{2,100}\/?$/i.test(url.pathname)) continue;
      links.add('https://www.manovino.co.il' + url.pathname);
    } catch { /* malformed pasted URL */ }
  }
  return [...links];
}

export function priorCampaign(message, thread) {
  if (/https?:\/\//i.test(message) || !/אותם|אותן|שיקודמו|הקמפיין|הבקבוקים|היינות האלה|תמשיך|שלהם|מהקישור|מהלינק/.test(message)) return [];
  for (const run of thread.slice(-8).reverse()) {
    if (/https?:\/\//i.test(run.request)) return campaignLinks(run.request);
  }
  return [];
}
