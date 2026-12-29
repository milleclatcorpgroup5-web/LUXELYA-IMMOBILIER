'use strict';

const COUNTRIES = Object.freeze([
  'Haïti', 'République dominicaine', 'Jamaïque', 'Barbade',
  'Trinité-et-Tobago', 'Bahamas', 'Sainte-Lucie', 'Grenade',
  'Antigua-et-Barbuda', 'Dominique', 'Saint-Kitts-et-Nevis',
  'Saint-Vincent-et-les-Grenadines', 'Cuba', 'Porto Rico', 'Aruba',
  'Curaçao', 'Guadeloupe', 'Martinique', 'Autre territoire caribéen'
]);

const CURRENCIES = Object.freeze([
  'USD', 'HTG', 'EUR', 'CAD', 'DOP', 'XCD', 'JMD', 'TTD', 'BSD', 'BBD'
]);

const ROLES = Object.freeze(['client', 'agent', 'admin', 'director']);
const LEAD_STATES = Object.freeze(['new', 'progress', 'closed']);
const APPOINTMENT_STATES = Object.freeze(['new', 'confirmed', 'cancelled']);

const ALLOWED_IMAGE_HOSTS = Object.freeze([
  'firebasestorage.googleapis.com', 'storage.googleapis.com', 'images.unsplash.com'
]);

function canGrantStaffRole(callerIsSuperAdmin, requestedRole) {
  return ROLES.includes(requestedRole) && (callerIsSuperAdmin === true || requestedRole === 'agent');
}

function agentCanEditProperty(agentUid, property) {
  return Boolean(property && property.agentId === agentUid && ['draft', 'pending', 'rejected'].includes(property.status));
}

function recordAssignedToAgent(agentUid, record) {
  return Boolean(record && record.agentId === agentUid);
}

function statusAfterPropertyEdit(currentStatus) {
  return currentStatus === 'rejected' ? 'pending' : currentStatus;
}

function defaultFail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function validatePropertyPayload(raw, fail = defaultFail) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('invalid-argument', 'Les données de la propriété sont invalides.');
  }

  const text = (value, max, field) => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
      fail('invalid-argument', `Champ invalide : ${field}.`);
    }
    return value.trim();
  };
  const number = (value, max, field) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > max) {
      fail('invalid-argument', `Valeur invalide : ${field}.`);
    }
    return n;
  };

  const mode = raw.mode;
  const currency = raw.currency;
  if (!['Vente', 'Location'].includes(mode)) fail('invalid-argument', 'Type d’opération invalide.');
  if (!COUNTRIES.includes(raw.country)) fail('invalid-argument', 'Pays ou territoire non autorisé dans cette version.');
  if (!CURRENCIES.includes(currency)) fail('invalid-argument', 'Devise invalide.');

  const image = typeof raw.image === 'string' ? raw.image.trim() : '';
  let imageHost = '';
  if (image) {
    try {
      const parsed = new URL(image);
      imageHost = parsed.hostname.toLowerCase();
    } catch (_) {
      fail('invalid-argument', 'URL de photo invalide.');
    }
  }
  if (image.length > 2048 || (image && (!/^https:\/\//i.test(image) || !ALLOWED_IMAGE_HOSTS.includes(imageHost)))) {
    fail('invalid-argument', 'Hébergeur ou URL de photo non autorisé.');
  }

  return {
    title: text(raw.title, 140, 'titre'),
    type: text(raw.type, 40, 'type'),
    mode,
    country: raw.country,
    city: text(raw.city, 100, 'ville'),
    price: number(raw.price, 100000000000, 'prix'),
    currency,
    area: number(raw.area ?? 0, 1000000, 'superficie'),
    beds: number(raw.beds ?? 0, 100, 'chambres'),
    baths: number(raw.baths ?? 0, 100, 'salles de bain'),
    image: image || 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6',
    description: text(raw.description, 6000, 'description')
  };
}

module.exports = { COUNTRIES, CURRENCIES, ROLES, LEAD_STATES, APPOINTMENT_STATES, ALLOWED_IMAGE_HOSTS, canGrantStaffRole, agentCanEditProperty, recordAssignedToAgent, statusAfterPropertyEdit, validatePropertyPayload };
