import type { Banner, Category, StoreSettings } from '../types/store';

const NOW = '2026-12-04T00:00:00.000Z';

export const HERO_IMAGE = '/src/assets/images/hero_scientific_lab_1796408332708.jpg';

export const INITIAL_CATEGORIES: Category[] = [
  {
    id: 'lab-glassware',
    name: 'Laboratory Glassware',
    slug: 'lab-glassware',
    description: 'Borosilicate 3.3 flasks, beakers, burettes, and volumetric cylinders.',
    displayOrder: 1,
    isActive: true,
  },
  {
    id: 'lab-chemicals',
    name: 'Laboratory Chemicals',
    slug: 'lab-chemicals',
    description: 'Analytical grade reagents, pH buffers, and standard volumetric solutions.',
    displayOrder: 2,
    isActive: true,
  },
  {
    id: 'scientific-instruments',
    name: 'Scientific Instruments',
    slug: 'scientific-instruments',
    description: 'Optical microscopes, analytical balances, and benchtop analyzers.',
    displayOrder: 3,
    isActive: true,
  },
  {
    id: 'measuring-instruments',
    name: 'Measuring Instruments',
    slug: 'measuring-instruments',
    description: 'Digital pH meters, micropipettes, thermometers, and precision gauges.',
    displayOrder: 4,
    isActive: true,
  },
  {
    id: 'lab-equipment',
    name: 'Laboratory Equipment',
    slug: 'lab-equipment',
    description: 'Magnetic stirrers, heating mantles, autoclaves, and centrifuges.',
    displayOrder: 5,
    isActive: true,
  },
  {
    id: 'lab-consumables',
    name: 'Laboratory Consumables',
    slug: 'lab-consumables',
    description: 'Filter papers, pipette tips, cuvettes, sample vials, and wash bottles.',
    displayOrder: 6,
    isActive: true,
  },
  {
    id: 'safety-equipment',
    name: 'Safety Equipment',
    slug: 'safety-equipment',
    description: 'Chemical splash goggles, nitrile gloves, lab coats, and eyewash kits.',
    displayOrder: 7,
    isActive: true,
  },
  {
    id: 'educational-supplies',
    name: 'Educational Laboratory Supplies',
    slug: 'educational-supplies',
    description: 'College and school practical kits for chemistry, physics, and biology.',
    displayOrder: 8,
    isActive: true,
  },
];

export const INITIAL_BANNERS: Banner[] = [
  {
    id: 'banner-academic-season',
    title: 'Academic & Institutional Lab Procurement',
    subtitle:
      'Request itemized GST quotations for college chemistry, physics, and quality-control laboratories across Kadapa & Andhra Pradesh.',
    ctaLabel: 'Explore Catalogue',
    targetCategory: 'lab-glassware',
    isActive: true,
    updatedAt: NOW,
  },
];

export const INITIAL_STORE_SETTINGS: StoreSettings = {
  businessName: 'Tharun Scientifics',
  contactPerson: 'V. Sreenivas',
  address: '2/562, Nagarajupeta',
  city: 'Kadapa',
  state: 'Andhra Pradesh',
  pinCode: '516001',
  phone: '7989114508',
  secondaryPhone: '8500231163',
  email: 'tharunscientifics.kdp@gmail.com',
  gstin: '37BMNPS4557C1ZN',
  openingHours: 'Mon – Sat: 9:30 AM – 7:00 PM IST',
  gstPercent: 18,
  freeDeliveryThresholdInr: 5000,
  standardDeliveryFeeInr: 180,
  codEnabled: true,
  quoteRequestEnabled: true,
  upiPaymentEnabled: true,
  upiQrUrl: '/assets/invoice/ts-upi-qr.png',
  upiId: '',
  bankName: 'UNION BANK OF INDIA, VIJAYAWADA',
  bankAccountNumber: '407505080000106',
  bankIfsc: 'UBIN0540757',
  invoiceTerms: 'Thanks for doing business with us!',
  invoiceQrUrl: '/assets/invoice/ts-upi-qr.png',
  invoiceStampUrl: '/assets/invoice/ts-stamp-sign.png',
  invoiceSignatureUrl: '',
  isPlaceholderContact: false,
  updatedAt: NOW,
};
