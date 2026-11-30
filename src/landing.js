import './landing.css';
import { track, signup } from './track.js';

track('visit');

document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-track]');
  if (a) track(a.dataset.track, a.dataset.where || '');
});

const form = document.getElementById('signup');
const msg = document.getElementById('signupMsg');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = form.email.value.trim();
  msg.className = 'form-msg';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    msg.textContent = 'Enter an email address like you@example.com.';
    msg.classList.add('err');
    form.email.focus();
    return;
  }
  const btn = form.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Saving';
  try {
    await signup(email, form.planning.value);
    track('signup', form.planning.value);
    form.classList.add('done');
    msg.textContent = "You're on the list. Thanks!";
    msg.classList.add('ok');
  } catch {
    msg.textContent = "That didn't go through. Check your connection and try again.";
    msg.classList.add('err');
    btn.disabled = false;
    btn.textContent = 'Keep me posted';
  }
});
