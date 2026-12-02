const { catalog } = require('./catalog-service');
const maxFileSize = 64 * 1024;

function validateIds(ids) {
  if (!Array.isArray(ids) || ids.length > 250 ||
      ids.some(id => typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id))) {
    throw new Error('The setup file contains an invalid app list.');
  }
  const knownIds = new Set(catalog.map(app => app.id));
  const uniqueIds = [...new Set(ids)];
  return {
    ids: uniqueIds.filter(id => knownIds.has(id)),
    unknown: uniqueIds.filter(id => !knownIds.has(id))
  };
}

function readProfile(text) {
  if (Buffer.byteLength(text, 'utf8') > maxFileSize) {
    throw new Error('The setup file is larger than 64 KB.');
  }
  let profile;
  try {
    profile = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('The setup file could not be read as JSON.');
  }
  if (profile?.format !== 'appset' || profile.version !== 1) {
    throw new Error('Choose an AppSet setup file in version 1 format.');
  }
  return validateIds(profile.apps);
}

function writeProfile(ids) {
  const { ids: known, unknown } = validateIds(ids);
  if (unknown.length || !known.length) {
    throw new Error('Select at least one app from the catalog before saving.');
  }
  return JSON.stringify({ format: 'appset', version: 1, apps: known }, null, 2) + '\n';
}

module.exports = { maxFileSize, readProfile, writeProfile, validateIds };
