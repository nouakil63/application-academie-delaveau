import test from "node:test";
import assert from "node:assert/strict";
import { normalizePhone, phoneHref, formatAddress, checkContact, missingContact, CONTACT_LIMITS } from "../contact.js";

test("un numéro français est rangé par paires, quelle que soit la saisie", () => {
  for (const raw of ["0612345678", "06 12 34 56 78", "06.12.34.56.78", "06-12-34-56-78", " 06 12 34 56 78 ", "+33612345678", "+33 6 12 34 56 78", "+33 (0)6 12 34 56 78", "0033612345678"]) {
    assert.equal(normalizePhone(raw), "06 12 34 56 78", raw);
  }
  assert.equal(normalizePhone("02 31 00 00 00"), "02 31 00 00 00");
});

test("un numéro étranger garde son indicatif", () => {
  assert.equal(normalizePhone("+41 79 123 45 67"), "+41791234567");
  assert.equal(normalizePhone("0032 470 12 34 56"), "+32470123456");
  assert.equal(normalizePhone("07911 123456"), "07911123456");
});

test("une saisie qui n'est pas un numéro est refusée", () => {
  for (const raw of ["", "   ", null, undefined, "aucun", "06 12 34", "0612345678901234567", "06 12 34 56 7a", "+", "++33612345678"]) {
    assert.equal(normalizePhone(raw), null, String(raw));
  }
});

test("le lien d'appel ajoute l'indicatif français", () => {
  assert.equal(phoneHref("06 12 34 56 78"), "tel:+33612345678");
  assert.equal(phoneHref("+41791234567"), "tel:+41791234567");
  assert.equal(phoneHref(""), "");
  assert.equal(phoneHref(null), "");
});

test("l'adresse s'affiche sur une ligne, même incomplète", () => {
  assert.equal(formatAddress({ address: "12 rue des Lilas", postalCode: "14000", city: "Caen" }), "12 rue des Lilas, 14000 Caen");
  assert.equal(formatAddress({ address: "12 rue des Lilas", postalCode: "", city: "Caen" }), "12 rue des Lilas, Caen");
  assert.equal(formatAddress({ postalCode: "14000", city: "Caen" }), "14000 Caen");
  assert.equal(formatAddress({}), "");
  assert.equal(formatAddress(null), "");
});

test("les coordonnées complètes d'un élève sont nettoyées", () => {
  const { values, error } = checkContact({ phone: "0612345678", address: "  12  rue des Lilas ", postalCode: " 14000 ", city: " Caen " });
  assert.equal(error, undefined);
  assert.deepEqual(values, { phone: "06 12 34 56 78", address: "12 rue des Lilas", postalCode: "14000", city: "Caen" });
});

test("chaque champ manquant ou faux donne son propre message", () => {
  const good = { phone: "0612345678", address: "12 rue des Lilas", postalCode: "14000", city: "Caen" };
  assert.match(checkContact({ ...good, phone: "06" }).error, /téléphone/);
  assert.match(checkContact({ ...good, address: "" }).error, /rue/);
  assert.match(checkContact({ ...good, postalCode: "" }).error, /Code postal/);
  assert.match(checkContact({ ...good, postalCode: "<b>" }).error, /Code postal/);
  assert.match(checkContact({ ...good, city: "" }).error, /ville/);
  assert.match(checkContact({ ...good, address: "x".repeat(CONTACT_LIMITS.address + 1) }).error, /trop longue/);
  assert.match(checkContact({ ...good, city: "x".repeat(CONTACT_LIMITS.city + 1) }).error, /trop long/);
  assert.equal(checkContact(null).values, undefined);
});

test("les codes postaux étrangers passent", () => {
  const good = { phone: "0612345678", address: "12 rue des Lilas", city: "Londres" };
  assert.equal(checkContact({ ...good, postalCode: "sw1a 1aa" }).values.postalCode, "SW1A 1AA");
  assert.equal(checkContact({ ...good, postalCode: "1205" }).values.postalCode, "1205");
});

test("un parent ne donne que son téléphone", () => {
  assert.deepEqual(checkContact({ phone: "06 12 34 56 78" }, ["phone"]), { values: { phone: "06 12 34 56 78" } });
  assert.match(checkContact({ phone: "" }, ["phone"]).error, /téléphone/);
});

test("ce qui reste à renseigner déclenche la relance", () => {
  assert.deepEqual(missingContact({ phone: "06 12 34 56 78", address: "12 rue des Lilas", postalCode: "14000", city: "Caen" }), []);
  assert.deepEqual(missingContact({ phone: "06 12 34 56 78", address: " ", postalCode: null }), ["address", "postalCode", "city"]);
  assert.deepEqual(missingContact(null), ["phone", "address", "postalCode", "city"]);
  assert.deepEqual(missingContact({ phone: null }, ["phone"]), ["phone"]);
  assert.deepEqual(missingContact({ phone: "06 12 34 56 78" }, ["phone"]), []);
});

test("les valeurs acceptées tiennent dans les limites de la base", () => {
  const { values } = checkContact({ phone: "+123456789012345", address: "x".repeat(CONTACT_LIMITS.address), postalCode: "ABCDEFGHIJKL", city: "y".repeat(CONTACT_LIMITS.city) });
  assert.ok(values.phone.length <= CONTACT_LIMITS.phone);
  assert.ok(values.address.length <= CONTACT_LIMITS.address);
  assert.ok(values.postalCode.length <= CONTACT_LIMITS.postalCode);
  assert.ok(values.city.length <= CONTACT_LIMITS.city);
});
