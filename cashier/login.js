document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('cashier-login-form');
  const message = document.getElementById('login-message');
  const password = document.getElementById('password');
  const togglePassword = document.getElementById('toggle-password');

  togglePassword.addEventListener('click', () => {
    const reveal = password.type === 'password';
    password.type = reveal ? 'text' : 'password';
    togglePassword.textContent = reveal ? 'Hide' : 'Show';
    togglePassword.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    togglePassword.setAttribute('aria-pressed', String(reveal));
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    message.hidden = true;
    try {
      const response = await fetch('/api/cashier/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          username: document.getElementById('username').value.trim(),
          password: password.value
        })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not sign in.');
      window.location.replace('/cashier/shop-dashboard/');
    } catch (error) {
      message.textContent = error.message || 'Could not connect to cashier sign-in.';
      message.hidden = false;
      submit.disabled = false;
    }
  });

  fetch('/api/cashier/session', { credentials: 'same-origin' })
    .then(response => {
      if (response.ok) window.location.replace('/cashier/shop-dashboard/');
    })
    .catch(error => console.error('Could not check cashier session:', error));
});
