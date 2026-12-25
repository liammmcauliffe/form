const LOCATIONS = [
  'San Francisco, California, United States',
  'San Diego, California, United States',
  'San Antonio, Texas, United States',
  'Springfield, Illinois, United States',
  'Springfield, Missouri, United States',
  'London, England, United Kingdom',
  'London, Ontario, Canada',
  'New York, New York, United States',
];

/** What a location search returns. @param {string} text */
export const findLocations = (text) =>
  text ? LOCATIONS.filter((name) => name.toLowerCase().includes(text.trim().toLowerCase())).map((name) => ({ name })) : [];
