/**
 * An employer's own page with the application embedded from another address.
 * localhost and 127.0.0.1 count as different sites, as they would in real life.
 * @param {import('./server.js').PageDetails} page
 */
export const employerPage = ({ job, port }) => `<!doctype html><meta charset="utf-8">
<title>${job} | Practice Co Careers</title>
<h1>Join Practice Co</h1>
<label for="newsletter">Newsletter email</label> <input id="newsletter" type="email">
<div id="grnhse_app"></div>
<script>
// Greenhouse's own script adds the frame once the page has loaded.
addEventListener('load', () => setTimeout(() => {
  const frame = document.createElement('iframe');
  Object.assign(frame, { id: 'grnhse_iframe', title: 'Job application', width: 900, height: 2400, src: 'http://127.0.0.1:${port}/greenhouse/${job}?questions=all' });
  document.querySelector('#grnhse_app').append(frame);
}, 100));
</script>
<iframe title="Tracker" style="display:none" src="http://127.0.0.1:${port}/plain/Tracker"></iframe>`;
