import * as store from './firebase-client.js';
import * as schoolClient from './school-client.js';
export { store, schoolClient };

export function initializeAccess({ onUser, onConnection, onError }) {
  const button = document.querySelector('#login-button');
  button.disabled = !store.configured;

  document.querySelector('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    button.disabled = true;
    schoolClient.setPreferredMode('independent');
    try { await store.login(); }
    catch (error) { onError(error); }
    finally { button.disabled = !store.configured; }
  });

  document.querySelector('#sign-out-button').addEventListener('click', async () => {
    schoolClient.setPreferredMode(null);
    try { await store.logout(); }
    catch (error) { onError(error); }
  });

  // Add School-Managed sign-in options (Managed Teacher username/password + School Admin Google)
  const accessContent = document.querySelector('.access-content');
  if (accessContent && !accessContent.querySelector('#school-auth-panel')) {
    const details = document.createElement('details');
    details.id = 'school-auth-panel';
    details.className = 'school-auth-details';
    details.innerHTML = `
      <summary>School-Managed Account (Teacher or Admin)</summary>
      <form id="school-teacher-login-form" class="access-form school-login-form">
        <p class="field-hint">Managed teachers sign in using the school number, username, and password issued by your School Admin.</p>
        <label>School # or Code<input name="schoolNumber" required maxlength="128" placeholder="e.g. 42"></label>
        <label>City (only if multiple schools share this number)<input name="city" maxlength="80" placeholder="Optional"></label>
        <label>Username<input name="username" required maxlength="40" autocomplete="username" placeholder="e.g. d.karimova"></label>
        <label>Password<input name="password" type="password" required minlength="1" autocomplete="current-password"></label>
        <button type="submit" class="button button-primary button-wide" id="school-teacher-login-button">Sign in as School Teacher</button>
      </form>
      <div class="school-admin-signin">
        <p class="field-hint">Headteacher / School Admin:</p>
        <button type="button" class="button button-quiet button-wide" id="school-admin-login-button">Continue with Google (School Admin)</button>
      </div>
    `;
    accessContent.append(details);

    const teacherForm = details.querySelector('#school-teacher-login-form');
    teacherForm.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = details.querySelector('#school-teacher-login-button');
      btn.disabled = true;
      try {
        await schoolClient.usernameLogin({
          schoolNumber: teacherForm.elements.schoolNumber.value,
          city: teacherForm.elements.city.value,
          username: teacherForm.elements.username.value,
          password: teacherForm.elements.password.value,
        });
      } catch (error) {
        onError(error);
      } finally {
        btn.disabled = false;
      }
    });

    const adminBtn = details.querySelector('#school-admin-login-button');
    adminBtn.disabled = !store.configured;
    adminBtn.addEventListener('click', async () => {
      adminBtn.disabled = true;
      schoolClient.setPreferredMode('school');
      try { await store.login(); }
      catch (error) { onError(error); }
      finally { adminBtn.disabled = !store.configured; }
    });
  }

  store.observeAuth(onUser);
  store.observeConnection(onConnection);

  if (store.emulatorMode) {
    const form = document.createElement('form');
    form.className = 'access-form';
    form.id = 'emulator-login';
    form.innerHTML = '<p>Local emulator only</p><label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" minlength="6" required></label><button class="button" type="submit">Sign in locally</button>';
    document.querySelector('.access-content').append(form);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try { await store.emulatorLogin(form.elements.email.value, form.elements.password.value); }
      catch (error) { onError(error); }
    });
  }
}
