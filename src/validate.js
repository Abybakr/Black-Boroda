'use strict';
/* Проверка и очистка входных данных. База всё равно перепроверяет, но понятную
 * ошибку пользователю лучше дать до обращения к ней. */
const { HttpError } = require('./http');

// Одна строка без управляющих символов
const line = (v, max) => String(v == null ? '' : v)
  .replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Многострочный текст
const text = (v, max) => String(v == null ? '' : v)
  .replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
  .replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
  && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

function int(v, field, min = 1, max = 2147483647) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, 'bad_' + field);
  return n;
}

function date(v, field = 'date') {
  const s = String(v || '');
  if (!isDate(s)) throw new HttpError(400, 'bad_' + field);
  return s;
}

function time(v, field = 'time') {
  const s = String(v || '');
  if (!isTime(s)) throw new HttpError(400, 'bad_' + field);
  return s;
}

function intList(v, field, maxItems = 6) {
  const arr = Array.isArray(v) ? v : String(v || '').split(',').filter(Boolean);
  if (!arr.length || arr.length > maxItems) throw new HttpError(400, 'bad_' + field);
  const out = arr.map((x) => int(x, field));
  if (new Set(out).size !== out.length) throw new HttpError(400, 'bad_' + field);
  return out;
}

function phone(v) {
  const s = line(v, 25);
  const digits = s.replace(/\D/g, '');
  if (!(digits.length === 10 || (digits.length === 11 && /^[78]/.test(digits)))) throw new HttpError(400, 'bad_phone');
  return s;
}

function email(v) {
  const s = line(v, 120);
  if (!s) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw new HttpError(400, 'bad_email');
  return s;
}

function name(v) {
  const s = line(v, 60);
  if (s.length < 2 || !/[A-Za-zА-Яа-яЁё]/.test(s)) throw new HttpError(400, 'bad_name');
  return s;
}

function oneOf(v, list, field) {
  if (!list.includes(v)) throw new HttpError(400, 'bad_' + field);
  return v;
}

module.exports = { line, text, int, date, time, intList, phone, email, name, oneOf, isDate };
