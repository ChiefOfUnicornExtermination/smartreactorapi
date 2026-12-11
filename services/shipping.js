const crypto = require('crypto');

// Mock rates and the test warehouse are for local development and tests only.
function mocksAllowed() {
  return process.env.NODE_ENV !== 'production';
}

// Lazily created so a missing module or key never crashes server startup.
let client;
let clientKey;
function getClient() {
  const apiKey = process.env.EASYPOST_API_KEY;
  if (!apiKey) return null;
  if (client && clientKey === apiKey) return client;
  try {
    const EasyPost = require('@easypost/api');
    const EasyPostClient = EasyPost.default || EasyPost.Client || EasyPost;
    client = new EasyPostClient(apiKey);
    clientKey = apiKey;
    return client;
  } catch (err) {
    console.error('[EASYPOST] Failed to initialize client:', err.message);
    return null;
  }
}

// Get warehouse configuration from environment
function getWarehouseForCountry(destinationCountry) {
  // Map destination countries to warehouse regions
  const countryToWarehouse = {
    // Japan warehouse for Japan and nearby countries
    JP: 'JP',
    // China warehouse for China and nearby countries
    CN: 'CN',
    // Everything else ships from US warehouse
  };

  const warehouseKey = countryToWarehouse[destinationCountry] || 'US';
  
  // Try to get from environment, with fallback for testing
  const name = process.env[`WAREHOUSE_${warehouseKey}_NAME`];
  const address_line1 = process.env[`WAREHOUSE_${warehouseKey}_ADDRESS_LINE1`];
  const city = process.env[`WAREHOUSE_${warehouseKey}_CITY`];
  const region = process.env[`WAREHOUSE_${warehouseKey}_REGION`];
  const postal_code = process.env[`WAREHOUSE_${warehouseKey}_POSTAL_CODE`];
  const country = process.env[`WAREHOUSE_${warehouseKey}_COUNTRY`];

  if (!name || !address_line1 || !city || !country) {
    if (!mocksAllowed()) {
      throw new Error(`Warehouse ${warehouseKey} is not configured`);
    }
    // Development/tests only - provide mock warehouse
    console.warn(`[WAREHOUSE] Incomplete config for ${warehouseKey}, using test warehouse`);
    
    const testWarehouses = {
      US: {
        name: 'Test Warehouse US',
        address_line1: '123 Main St',
        city: 'Phoenix',
        region: 'AZ',
        postal_code: '85001',
        country: 'US'
      },
      JP: {
        name: 'Test Warehouse JP',
        address_line1: '1-2-3 Test St',
        city: 'Tokyo',
        region: 'Tokyo',
        postal_code: '100-0001',
        country: 'JP'
      },
      CN: {
        name: 'Test Warehouse CN',
        address_line1: '123 Test Road',
        city: 'Shanghai',
        region: 'Shanghai',
        postal_code: '200000',
        country: 'CN'
      }
    };
    
    return testWarehouses[warehouseKey] || testWarehouses.US;
  }

  return { name, address_line1, city, region, postal_code, country };
}

// Generate a short UUID for quote IDs
function generateQuoteId(prefix) {
  const random = crypto.randomBytes(6).toString('hex');
  return `${prefix}_${random}`;
}

// Validate shipping address
function validateShippingAddress(address) {
  const errors = {};
  
  if (!address || typeof address !== 'object') {
    return { valid: false, errors: { address: 'Address is required' } };
  }

  // Required fields
  const requiredFields = ['name', 'address_line1', 'city', 'postal_code', 'country'];
  for (const field of requiredFields) {
    if (!address[field] || typeof address[field] !== 'string' || !address[field].trim()) {
      errors[field] = `${field} is required`;
    }
  }

  // Country code format (must be 2-letter ISO code)
  if (address.country && !/^[a-zA-Z]{2}$/.test(address.country)) {
    errors.country = 'country must be a valid 2-letter country code';
  }

  // Name length
  if (address.name && address.name.length > 255) {
    errors.name = 'name is too long (max 255 characters)';
  }

  // Address fields length
  if (address.address_line1 && address.address_line1.length > 255) {
    errors.address_line1 = 'address_line1 is too long (max 255 characters)';
  }
  if (address.address_line2 && address.address_line2.length > 255) {
    errors.address_line2 = 'address_line2 is too long (max 255 characters)';
  }

  // City length
  if (address.city && address.city.length > 255) {
    errors.city = 'city is too long (max 255 characters)';
  }

  // Postal code length
  if (address.postal_code && address.postal_code.length > 20) {
    errors.postal_code = 'postal_code is too long (max 20 characters)';
  }

  // Region is optional but validate if present
  if (address.region && address.region.length > 255) {
    errors.region = 'region is too long (max 255 characters)';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors: Object.keys(errors).length === 0 ? null : errors
  };
}

// Convert shipping address to EasyPost Address object
function addressToEasyPostFormat(address) {
  return {
    name: address.name,
    street1: address.address_line1,
    street2: address.address_line2 || '',
    city: address.city,
    state: address.region || '',
    zip: address.postal_code,
    country: address.country,
    email: '', // Can be added if available
    phone: ''
  };
}

// Get shipping options from EasyPost for a given route
// Returns real carrier rates based on origin and destination
// Falls back to mock options outside production only; in production failures
// return available:false so customers never see fake prices.
const SHIPPING_UNAVAILABLE = {
  available: false,
  message: 'Shipping rates are temporarily unavailable. Please try again later.',
  carriers: []
};

async function getShippingOptionsForRoute(originAddress, destinationAddress) {
  try {
    const client = getClient();
    if (!client) {
      if (!mocksAllowed()) {
        console.error('[SHIPPING] EasyPost is not configured; refusing to return mock rates in production');
        return { ...SHIPPING_UNAVAILABLE };
      }
      console.warn('[SHIPPING] EasyPost not configured, using mock shipping options');
      return getMockShippingOptions();
    }

    // Create shipment for rate calculation
    // We use dummy parcel for now (1 lb, 12x12x12 inches)
    // In production, could calculate from actual cart items
    const shipment = await client.Shipment.create({
      to_address: addressToEasyPostFormat(destinationAddress),
      from_address: addressToEasyPostFormat(originAddress),
      parcel: {
        length: 12,
        width: 12,
        height: 12,
        weight: 16 // 1 lb in ounces
      }
    });

    // Extract rates from shipment
    if (!shipment.rates || shipment.rates.length === 0) {
      return {
        available: false,
        message: `No shipping options available from ${originAddress.city}, ${originAddress.country} to ${destinationAddress.city}, ${destinationAddress.country}`,
        carriers: []
      };
    }

    // Transform EasyPost rates to our format
    // EasyPost returns rates in cents
    const options = shipment.rates
      .filter(rate => rate.rate !== null) // Filter out null rates
      .map(rate => ({
        id: generateQuoteId('so'),
        carrier_code: rate.carrier,
        carrier_name: rate.carrier,
        service_code: rate.service,
        label: formatServiceLabel(rate.carrier, rate.service),
        shipping_minor: Math.round(parseFloat(rate.rate) * 100), // Convert to cents
        estimated_delivery_min_days: rate.est_delivery_days || 3,
        estimated_delivery_max_days: rate.est_delivery_days ? rate.est_delivery_days + 1 : 5,
        easypost_rate_id: rate.id // Store for label generation later
      }))
      .sort((a, b) => a.shipping_minor - b.shipping_minor); // Sort by price

    return {
      available: true,
      carriers: options,
      shipment_id: shipment.id // Store for later reference
    };
  } catch (err) {
    console.error('[EASYPOST] Error getting rates:', err.message);
    if (!mocksAllowed()) return { ...SHIPPING_UNAVAILABLE };
    return getMockShippingOptions();
  }
}

// Provide mock shipping options for development/testing
function getMockShippingOptions() {
  return {
    available: true,
    carriers: [
      {
        id: generateQuoteId('so'),
        carrier_code: 'USPS',
        service_code: 'Priority',
        label: 'USPS Priority Mail (3-5 days)',
        shipping_minor: 1200, // $12.00
        estimated_delivery_min_days: 3,
        estimated_delivery_max_days: 5,
        easypost_rate_id: 'mock_rate_1'
      },
      {
        id: generateQuoteId('so'),
        carrier_code: 'UPS',
        service_code: '2nd Day Air',
        label: 'UPS 2nd Day Air',
        shipping_minor: 2500, // $25.00
        estimated_delivery_min_days: 1,
        estimated_delivery_max_days: 2,
        easypost_rate_id: 'mock_rate_2'
      },
      {
        id: generateQuoteId('so'),
        carrier_code: 'FedEx',
        service_code: 'Express',
        label: 'FedEx Standard Overnight',
        shipping_minor: 4500, // $45.00
        estimated_delivery_min_days: 1,
        estimated_delivery_max_days: 1,
        easypost_rate_id: 'mock_rate_3'
      }
    ]
  };
}

// Format service label nicely
function formatServiceLabel(carrier, service) {
  const labels = {
    // USPS
    'USPS': {
      'First': 'USPS First Class',
      'Priority': 'USPS Priority Mail',
      'Express': 'USPS Priority Express',
      'Parcel Select': 'USPS Parcel Select'
    },
    // UPS
    'UPS': {
      'Ground': 'UPS Ground',
      '2nd Day Air': 'UPS 2nd Day Air',
      'Next Day Air': 'UPS Next Day Air',
      'Next Day Air Early AM': 'UPS Next Day Air Early AM'
    },
    // FedEx
    'FedEx': {
      'Ground': 'FedEx Ground',
      '2 Day': 'FedEx 2 Day',
      'Overnight': 'FedEx Overnight',
      'Standard Overnight': 'FedEx Standard Overnight'
    },
    // DHL
    'DHL': {
      'eCommerce': 'DHL eCommerce',
      'Ground': 'DHL Ground',
      'Express': 'DHL Express'
    },
    // Kuroneko Yamato (Japan)
    'Kuroneko Yamato': {
      'Standard': 'Kuroneko Yamato Standard',
      'Express': 'Kuroneko Yamato Express'
    }
  };

  const carrierLabels = labels[carrier];
  if (carrierLabels && carrierLabels[service]) {
    return carrierLabels[service];
  }

  // Fallback: combine carrier and service
  return `${carrier} ${service}`;
}

// Calculate tax based on country
// Simple MVP implementation: 20% VAT for EU countries
function calculateTax(countryCode, subtotalPlusShipping) {
  const euCountries = ['DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'AT', 'CH', 'SE', 'NO', 'DK', 'FI', 'GR', 'IE', 'LU', 'PT', 'CZ', 'PL', 'HU', 'RO', 'BG', 'HR', 'CY', 'MT', 'SK', 'SI'];
  
  if (euCountries.includes(countryCode)) {
    return Math.floor(subtotalPlusShipping * 0.20);
  }
  
  // No tax for non-EU (simplified for MVP)
  return 0;
}

// Quote expiration time in minutes
const QUOTE_EXPIRATION_MINUTES = 15;
const CHECKOUT_QUOTE_EXPIRATION_MINUTES = 10;

function getQuoteExpiresAt(minutesFromNow = QUOTE_EXPIRATION_MINUTES) {
  const expiresAt = new Date();
  expiresAt.setMinutes(expiresAt.getMinutes() + minutesFromNow);
  return expiresAt;
}

function getCheckoutQuoteExpiresAt() {
  return getQuoteExpiresAt(CHECKOUT_QUOTE_EXPIRATION_MINUTES);
}

// Check if quote is expired
function isQuoteExpired(expiresAtDate) {
  return new Date() > new Date(expiresAtDate);
}

module.exports = {
  generateQuoteId,
  validateShippingAddress,
  getShippingOptionsForRoute,
  getWarehouseForCountry,
  calculateTax,
  getQuoteExpiresAt,
  getCheckoutQuoteExpiresAt,
  isQuoteExpired,
  QUOTE_EXPIRATION_MINUTES,
  CHECKOUT_QUOTE_EXPIRATION_MINUTES
};
