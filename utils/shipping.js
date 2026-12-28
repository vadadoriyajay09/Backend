// Keep the checkout and API rules aligned. Existing records store country names.
const { getCountryData } = require("lib-address/lite");
const regions = new Intl.DisplayNames(["en"], { type: "region" });
const countries = [];
const codes = new Map([["usa", "US"], ["uk", "GB"], ["uae", "AE"], ["united states of america", "US"]]);
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
for (const a of alphabet) {
  for (const b of alphabet) {
    const code = a + b;
    if (!getCountryData(code)) continue;
    const name = regions.of(code);
    countries.push(name);
    codes.set(code.toLowerCase(), code);
    codes.set(name.toLowerCase(), code);
  }
}
countries.sort((a, b) => a.localeCompare(b, "en"));

function shippingRules(country) {
  const code = codes.get(String(country || "").trim().toLowerCase());
  const metadata = code && getCountryData(code);
  const required = metadata?.require || "AC";
  const postalLabel = code === "IN" ? "PIN code" : code === "US" ? "ZIP code" : "Postal code";
  const regionLabel = code === "AE" ? "Emirate" : "State / province / region";
  return {
    code, country: code ? regions.of(code) : "",
    postalLabel, regionLabel,
    needsCity: required.includes("C"),
    needsRegion: required.includes("S"),
    needsPostal: required.includes("Z"),
    postalError(value) {
      const text = String(value ?? "").trim();
      if (!text) return required.includes("Z") ? postalLabel + " is required" : "";
      if (text.length > 20 || (metadata?.zip && !new RegExp("^(?:" + metadata.zip + ")$", "i").test(text)))
        return "Enter a valid " + postalLabel + " for " + country;
      return "";
    }
  };
}

function addressError(address) {
  if (!address || ["country", "address_line_1", "address_line_2", "city", "state", "pincode", "zipcode"]
    .some(key => address[key] != null && typeof address[key] !== "string")) return "Invalid shipping address";
  const rules = shippingRules(address.country);
  if (!rules.code) return "Choose a country or territory";
  if (!address.address_line_1?.trim()) return "Enter a street address";
  if (rules.needsCity && !address.city?.trim()) return "Enter a city or town";
  if (rules.needsRegion && !address.state?.trim()) return "Enter " + rules.regionLabel.toLowerCase();
  return rules.postalError(address.pincode ?? address.zipcode);
}

module.exports = { countries, shippingRules, addressError };
