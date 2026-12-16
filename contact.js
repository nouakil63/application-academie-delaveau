// Coordonnées des familles : nettoyage et contrôle des saisies, sans accès réseau.

const PHONE_MAX = 30, ADDRESS_MAX = 200, POSTAL_MAX = 12, CITY_MAX = 100;

function tidy(value) { return String(value ?? "").replace(/\s+/g, " ").trim(); }

// Renvoie le numéro mis en forme, ou null s'il n'est pas exploitable.
// Les numéros français sont rangés par paires ; les autres gardent leur indicatif.
export function normalizePhone(raw) {
  let value = tidy(raw).replace(/\(0\)/g, "").replace(/[\s.\-()/]/g, "");
  if (value.startsWith("00")) value = `+${value.slice(2)}`;
  if (!/^\+?\d{8,15}$/.test(value)) return null;
  if (/^\+33[1-9]\d{8}$/.test(value)) value = `0${value.slice(3)}`;
  if (/^0[1-9]\d{8}$/.test(value)) return value.replace(/(\d{2})(?=\d)/g, "$1 ");
  return value;
}

// Lien d'appel : un numéro français part avec son indicatif pour fonctionner depuis l'étranger.
export function phoneHref(phone) {
  const value = String(phone ?? "").replace(/[^\d+]/g, "");
  if (!value) return "";
  return `tel:${/^0[1-9]\d{8}$/.test(value) ? `+33${value.slice(1)}` : value}`;
}

export function formatAddress(contact) {
  const street = tidy(contact?.address), town = [tidy(contact?.postalCode), tidy(contact?.city)].filter(Boolean).join(" ");
  return [street, town].filter(Boolean).join(", ");
}

// Contrôle une saisie de coordonnées. `fields` liste ce qui est demandé :
// l'élève donne téléphone et adresse, le parent seulement son téléphone.
// Renvoie { values } quand tout est bon, { error } avec un message à afficher sinon.
export function checkContact(input, fields = ["phone", "address", "postalCode", "city"]) {
  const values = {};
  if (fields.includes("phone")) {
    values.phone = normalizePhone(input?.phone);
    if (!values.phone) return { error: "Numéro de téléphone invalide. Exemple : 06 12 34 56 78" };
  }
  if (fields.includes("address")) {
    values.address = tidy(input?.address);
    if (values.address.length < 4) return { error: "Indique le numéro et la rue" };
    if (values.address.length > ADDRESS_MAX) return { error: "Adresse trop longue" };
  }
  if (fields.includes("postalCode")) {
    values.postalCode = tidy(input?.postalCode).toUpperCase();
    if (!/^[0-9A-Z][0-9A-Z \-]{2,11}$/.test(values.postalCode) || values.postalCode.length > POSTAL_MAX) return { error: "Code postal invalide. Exemple : 14000" };
  }
  if (fields.includes("city")) {
    values.city = tidy(input?.city);
    if (values.city.length < 2) return { error: "Indique la ville" };
    if (values.city.length > CITY_MAX) return { error: "Nom de ville trop long" };
  }
  return { values };
}

// Ce qu'il reste à renseigner, pour savoir s'il faut relancer la personne.
export function missingContact(contact, fields = ["phone", "address", "postalCode", "city"]) {
  return fields.filter(field => !tidy(contact?.[field]));
}

export const CONTACT_LIMITS = { phone: PHONE_MAX, address: ADDRESS_MAX, postalCode: POSTAL_MAX, city: CITY_MAX };
