/** An old-fashioned form unlike the three supported sites. Its text and boxes are barely connected. @param {import('./server.js').PageDetails} page */
export const plainPage = ({ job, extras = '' }) => `<!doctype html><meta charset="utf-8"><title>${job} - Corner Shop</title>
<style>.trap { position: absolute; top: -5000px } .none { height: 0; overflow: hidden } [hidden] { display: none }
.menu { border: 1px solid; width: 200px }</style>
<h1>Work with us</h1>
<p>Fill in every part.</p>
<form method="post">
<table>
  <tr><td>Your name *</td><td><input name="who"></td></tr>
  <tr><td>Town</td><td><input name="town" maxlength="12"></td></tr>
  <tr><td>Badge number</td><td><input name="badge" disabled></td></tr>
</table>
Mobile:<br><input name="mobile" type="tel"><br>
Hours per week:<br><input name="hours" type="number"><br>
<p>Date of birth</p><input type="date" name="born">
<p>Available from</p><input name="from" placeholder="MM/DD/YYYY">
<div><b>Which shift?</b><br>
  <input type="radio" name="shift" value="1">Morning <input type="radio" name="shift" value="2">Evening</div>
<p>Shop</p><select name="shop"><option value="">Choose one</option><option>North</option><option>South</option></select>
<p>Days you can work</p><select name="days" multiple><option>Monday</option><option>Tuesday</option><option>Wednesday</option></select>
<p id="role-name">Role</p>
<button type="button" id="role" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="role-name">Select a role</button>
<ul role="listbox" id="roles" class="menu" hidden><li role="option">Baker</li><li role="option">Cashier</li></ul>
<input type="hidden" name="role">
<p>About you</p><div contenteditable="true" id="about" style="min-height:40px;border:1px solid"></div>
<div>Which machines can you use?<br><label><input type="checkbox" name="oven"> Oven</label> <label><input type="checkbox" name="mixer"> Mixer</label></div>
<p>Own page</p><input type="url" name="page">
<p>Interview slot</p><input name="slot" readonly placeholder="Pick from the calendar">
<div><p>Do you smoke?</p><span><button type="button">Yes</button><button type="button">No</button></span></div>
<p><label><input type="checkbox" name="licence" id="licence"> I have a driving licence</label></p>
<div id="more" hidden><label for="years">Years driving</label><input id="years" name="years"></div>
<p>Greeting</p><input name="greeting" id="greeting">
<div class="trap"><label>Leave this blank <input name="url"></label></div>
<div class="none"><label>Leave this blank too <input name="site"></label></div>
<label style="opacity:0">And this <input name="extra"></label>
${extras}<button>Send</button>
</form>
<script>
const role = document.querySelector('#role'), roles = document.querySelector('#roles');
const open = (on) => { roles.hidden = !on; role.setAttribute('aria-expanded', on); };
role.onclick = () => open(roles.hidden);
roles.onclick = (event) => { role.textContent = event.target.textContent; document.querySelector('[name=role]').value = event.target.textContent; open(false); };
document.querySelector('#licence').onchange = (event) => { document.querySelector('#more').hidden = !event.target.checked; };
// This box quietly changes what's typed in it.
document.querySelector('#greeting').onchange = (event) => { setTimeout(() => { event.target.value = 'Hello'; }, 150); };
</script>`;
