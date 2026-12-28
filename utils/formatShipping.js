function locality(address) {
  return [address?.city, address?.state, address?.pincode, address?.country].filter(Boolean).join(", ");
}

function formatShipping(address) {
  return [address?.address_line_1, address?.address_line_2, locality(address)].filter(Boolean).join(", ");
}

module.exports = { locality, formatShipping };
