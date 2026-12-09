export type Lang = 'en' | 'mr';

const dict = {
  // Brand & Common
  appName: { en: 'My Nursery', mr: 'माझी नर्सरी' },
  appSubtitle: { en: 'Nursery Management ERP', mr: 'नर्सरी व्यवस्थापन प्रणाली' },
  save: { en: 'Save', mr: 'जतन करा' },
  cancel: { en: 'Cancel', mr: 'रद्द करा' },
  close: { en: 'Close', mr: 'बंद करा' },
  edit: { en: 'Edit', mr: 'संपादित करा' },
  view: { en: 'View', mr: 'पहा' },
  addNew: { en: 'Add New', mr: 'नवीन जोडा' },
  search: { en: 'Search', mr: 'शोधा' },
  filter: { en: 'Filter', mr: 'फिल्टर' },
  reset: { en: 'Reset', mr: 'रीसेट' },
  exportCsv: { en: 'Export CSV', mr: 'CSV डाउनलोड' },
  printPdf: { en: 'Print / PDF', mr: 'प्रिंट / PDF' },
  loading: { en: 'Loading...', mr: 'लोड होत आहे...' },
  noData: { en: 'No records found yet.', mr: 'अद्याप कोणतीही नोंद आढळली नाही.' },
  confirm: { en: 'Confirm', mr: 'निश्चित करा' },
  actions: { en: 'Actions', mr: 'कृती' },
  date: { en: 'Date', mr: 'तारीख' },
  status: { en: 'Status', mr: 'स्थिती' },
  notes: { en: 'Notes', mr: 'टीप' },
  total: { en: 'Total', mr: 'एकूण' },
  amount: { en: 'Amount', mr: 'रक्कम' },
  paid: { en: 'Paid', mr: 'भरलेले' },
  pending: { en: 'Pending', mr: 'थकबाकी' },
  quantity: { en: 'Quantity', mr: 'संख्या / प्रमाण' },
  unit: { en: 'Unit', mr: 'एकक' },
  rate: { en: 'Rate', mr: 'दर' },
  discount: { en: 'Discount', mr: 'सवलत' },
  tax: { en: 'Tax', mr: 'कर' },
  source: { en: 'Source', mr: 'स्रोत' },
  batch: { en: 'Batch', mr: 'बॅच' },
  category: { en: 'Category', mr: 'वर्ग' },
  product: { en: 'Product', mr: 'उत्पादन' },
  variety: { en: 'Variety', mr: 'जात / वाण' },
  mobile: { en: 'Mobile Number', mr: 'मोबाईल नंबर' },
  village: { en: 'Village', mr: 'गाव' },
  taluka: { en: 'Taluka', mr: 'तालुका' },
  district: { en: 'District', mr: 'जिल्हा' },
  state: { en: 'State', mr: 'राज्य' },
  address: { en: 'Address', mr: 'पत्ता' },
  logout: { en: 'Sign Out', mr: 'लॉग आउट' },
  installApp: { en: 'Install App', mr: 'अॅप इन्स्टॉल करा' },
  offlineMsg: {
    en: 'Internet connection unavailable. Please reconnect to sync live nursery data.',
    mr: 'इंटरनेट कनेक्शन उपलब्ध नाही. थेट नर्सरी डेटा सिंक करण्यासाठी कृपया पुन्हा कनेक्ट करा.',
  },

  // Sources & Types
  PURCHASED: { en: 'Purchased', mr: 'खरेदी केलेले' },
  NURSERY_PRODUCED: { en: 'Nursery Produced', mr: 'नर्सरी उत्पादित' },
  DIRECT: { en: 'Direct', mr: 'थेट' },
  SEEDS: { en: 'Seeds', mr: 'बियाणे' },
  SEEDLINGS: { en: 'Seedlings / Crops', mr: 'रोपे / पिके' },
  READY_PLANTS: { en: 'Ready Plants', mr: 'तयार झाडे' },
  GROWING_MATERIALS: { en: 'Growing Materials', mr: 'वाढ माध्यम' },
  FERTILIZERS: { en: 'Fertilizers', mr: 'खते' },
  CHEMICALS: { en: 'Chemicals', mr: 'कीटकनाशके / रसायने' },
  TRAYS_CONTAINERS: { en: 'Trays & Containers', mr: 'ट्रे आणि कुंड्या' },
  OTHER_MATERIALS: { en: 'Other Materials', mr: 'इतर साहित्य' },

  // Navigation Groups & Sub-items
  navDashboard: { en: 'Dashboard', mr: 'डॅशबोर्ड' },
  navStock: { en: 'Stock Management', mr: 'साठा व्यवस्थापन' },
  navAllStock: { en: 'All Stock', mr: 'सर्व साठा' },
  navSeeds: { en: 'Seeds', mr: 'बियाणे' },
  navSeedPackets: { en: 'Seed Packets', mr: 'बियाणे पॅकेट' },
  navPlants: { en: 'Plants', mr: 'झाडे आणि रोपे' },
  navGrowingMaterials: { en: 'Growing Materials', mr: 'वाढ माध्यम' },
  navFertilizersChemicals: { en: 'Fertilizers & Chemicals', mr: 'खते व रसायने' },
  navTraysContainers: { en: 'Trays & Containers', mr: 'ट्रे आणि कुंड्या' },
  navOtherMaterials: { en: 'Other Materials', mr: 'इतर साहित्य' },
  navStockTransactions: { en: 'Stock Transactions', mr: 'साठा व्यवहार नोंदवही' },
  navStockAdjustment: { en: 'Stock Adjustment', mr: 'साठा दुरुस्ती' },
  navLowStock: { en: 'Low Stock', mr: 'कमी साठा' },
  navExpiringStock: { en: 'Expiring Stock', mr: 'कालबाह्य साठा' },
  navProductMaster: { en: 'Product Master', mr: 'उत्पादन मास्टर' },
  navUnits: { en: 'Units & Conversions', mr: 'एकक आणि रूपांतरण' },

  navPurchase: { en: 'Purchase Management', mr: 'खरेदी व्यवस्थापन' },
  navNewPurchase: { en: 'New Purchase', mr: 'नवीन खरेदी' },
  navPlantPurchase: { en: 'Plant Purchase', mr: 'रोप / झाड खरेदी' },
  navPurchaseHistory: { en: 'Purchase History', mr: 'खरेदी इतिहास' },
  navPurchaseReturns: { en: 'Purchase Returns', mr: 'खरेदी परतावा' },
  navSuppliers: { en: 'Suppliers', mr: 'पुरवठादार' },
  navSupplierLedger: { en: 'Supplier Ledger', mr: 'पुरवठादार खातेवही' },

  navProduction: { en: 'Production Management', mr: 'उत्पादन व्यवस्थापन' },
  navSowing: { en: 'Sowing', mr: 'पेरणी नोंद' },
  navProductionBatches: { en: 'Production Batches', mr: 'उत्पादन बॅचेस' },
  navReadyPlants: { en: 'Ready Plants', mr: 'तयार रोपे' },

  navLabour: { en: 'Labour & HR', mr: 'मजूर व कर्मचारी व्यवस्थापन' },
  navLabourList: { en: 'Labour List', mr: 'मजूर यादी' },
  navDailyLabour: { en: 'Daily Labour Entry', mr: 'दैनिक मजुरी नोंद' },
  navLabourPayments: { en: 'Labour Payments', mr: 'मजूर पेमेंट' },
  navAttendance: { en: 'Attendance & Payroll', mr: 'हजेरी आणि पगार' },

  navExpenses: { en: 'Expense Management', mr: 'खर्च व्यवस्थापन' },
  navNewExpense: { en: 'New Expense', mr: 'नवीन खर्च' },
  navExpenseCategories: { en: 'Expense Categories', mr: 'खर्च प्रकार' },
  navExpenseHistory: { en: 'Expense History', mr: 'खर्च इतिहास' },

  navFarmers: { en: 'Farmer Management', mr: 'शेतकरी व्यवस्थापन' },
  navFarmerRecords: { en: 'Farmer Records', mr: 'शेतकरी नोंदी' },
  navFarmerLedger: { en: 'Farmer Ledger', mr: 'शेतकरी खातेवही' },

  navSalesBilling: { en: 'Sales & Billing', mr: 'विक्री आणि बिलिंग' },
  navNewInvoice: { en: 'New Invoice', mr: 'नवीन बिल' },
  navAdvanceBookings: { en: 'Advance Bookings', mr: 'आगाऊ बुकिंग' },
  navAllInvoices: { en: 'All Invoices', mr: 'सर्व बिले' },
  navPayments: { en: 'Payments', mr: 'जमा रक्कम' },
  navOutstanding: { en: 'Outstanding', mr: 'येणे बाकी' },
  navSalesReturns: { en: 'Sales Returns', mr: 'विक्री परतावा' },

  navHarvest: { en: 'Harvest & Follow-up', mr: 'काढणी व पाठपुरावा' },
  navTasks: { en: 'Daily Tasks', mr: 'दैनिक कामे' },
  navUpcomingHarvest: { en: 'Upcoming Harvest', mr: 'आगामी काढणी' },
  navTodayReminders: { en: "Today's Reminders", mr: 'आजची स्मरणपत्रे' },
  navOverdueFollowups: { en: 'Overdue Follow-ups', mr: 'थकित पाठपुरावा' },
  navCompletedFollowups: { en: 'Completed Follow-ups', mr: 'पूर्ण झालेले' },
  navFollowupHistory: { en: 'Follow-up History', mr: 'पाठपुरावा इतिहास' },

  navReports: { en: 'Reports & Analytics', mr: 'अहवाल आणि विश्लेषण' },
  navSettings: { en: 'Settings', mr: 'सेटिंग्ज' },
  navNotifications: { en: 'Notifications', mr: 'सूचना' },

  // Dashboard
  today: { en: 'Today', mr: 'आज' },
  yesterday: { en: 'Yesterday', mr: 'काल' },
  last7Days: { en: 'Last 7 Days', mr: 'मागील ७ दिवस' },
  thisMonth: { en: 'This Month', mr: 'हा महिना' },
  prevMonth: { en: 'Previous Month', mr: 'मागील महिना' },
  customRange: { en: 'Custom Range', mr: 'कस्टम तारीख' },

  totalProducts: { en: 'Total Products', mr: 'एकूण उत्पादने' },
  totalStockQty: { en: 'Total Stock Qty', mr: 'एकूण साठा' },
  totalStockValue: { en: 'Total Stock Value', mr: 'एकूण साठा मूल्य' },
  seedsStock: { en: 'Seeds Stock', mr: 'बियाणे साठा' },
  readyPlants: { en: 'Ready Plants', mr: 'तयार झाडे/रोपे' },
  purchasedPlants: { en: 'Purchased Plants', mr: 'खरेदी झाडे' },
  producedPlants: { en: 'Nursery Produced', mr: 'नर्सरी उत्पादित' },
  activeBatches: { en: 'Active Batches', mr: 'सक्रिय बॅचेस' },
  lowStockItems: { en: 'Low Stock Items', mr: 'कमी साठा वस्तू' },
  expiringItems: { en: 'Expiring Items', mr: 'कालबाह्य होणाऱ्या वस्तू' },
  todaySales: { en: "Today's Sales", mr: 'आजची विक्री' },
  monthlySales: { en: 'Monthly Sales', mr: 'मासिक विक्री' },
  todayPurchases: { en: "Today's Purchases", mr: 'आजची खरेदी' },
  monthlyPurchases: { en: 'Monthly Purchases', mr: 'मासिक खरेदी' },
  periodExpenses: { en: 'Period Expenses', mr: 'कालावधी खर्च' },
  customerOutstanding: { en: 'Farmer Outstanding', mr: 'शेतकरी येणे बाकी' },
  supplierOutstanding: { en: 'Supplier Payable', mr: 'पुरवठादार देणे बाकी' },
  harvestReminders: { en: 'Harvest Reminders', mr: 'काढणी स्मरणपत्रे' },

  salesOverview: { en: 'Sales Overview', mr: 'विक्री आढावा' },
  purchaseOverview: { en: 'Purchase Overview', mr: 'खरेदी आढावा' },
  productionOverview: { en: 'Production Overview', mr: 'उत्पादन आढावा' },
  stockAlerts: { en: 'Stock Alerts', mr: 'साठा सूचना' },
  financialOverview: { en: 'Financial Overview', mr: 'आर्थिक आढावा' },
  followupOverview: { en: 'Follow-up Overview', mr: 'पाठपुरावा आढावा' },

  revenue: { en: 'Total Revenue', mr: 'एकूण महसूल' },
  cogs: { en: 'Cost of Goods Sold', mr: 'विकलेल्या मालाची किंमत (COGS)' },
  grossProfit: { en: 'Gross Profit', mr: 'ढोबळ नफा' },
  operatingExpenses: { en: 'Operating Expenses', mr: 'चालू खर्च' },
  generalLabour: { en: 'General Labour', mr: 'सामान्य मजुरी' },
  netProfitEstimate: { en: 'Net Profit', mr: 'निव्वळ नफा' },

  // Invoice Print
  taxInvoice: { en: 'INVOICE / BILL', mr: 'देयक / बिल' },
  billToFarmer: { en: 'Farmer / Customer Details', mr: 'शेतकरी / ग्राहक तपशील' },
  invoiceNo: { en: 'Invoice No.', mr: 'बिल क्र.' },
  invoiceDate: { en: 'Invoice Date', mr: 'बिल तारीख' },
  paidAmount: { en: 'Paid Amount', mr: 'जमा रक्कम' },
  balanceDue: { en: 'Balance Due', mr: 'बाकी रक्कम' },
  paymentMode: { en: 'Payment Mode', mr: 'पेमेंट पद्धत' },
  termsNotes: { en: 'Terms & Notes', mr: 'अटी आणि टीप' },
  authorizedSign: { en: 'Authorized Signature', mr: 'अधिकृत स्वाक्षरी' },
} as const;

export type TranslationKey = keyof typeof dict;

export function tr(key: TranslationKey, lang: Lang): string {
  return dict[key][lang] ?? dict[key].en;
}

export function getStatusLabel(status: string, lang: Lang): string {
  const map: Record<string, { en: string; mr: string }> = {
    PAID: { en: 'Paid', mr: 'पूर्ण भरलेले' },
    PARTIAL: { en: 'Partial', mr: 'अंशतः भरलेले' },
    PENDING: { en: 'Pending', mr: 'बाकी' },
    CONFIRMED: { en: 'Confirmed', mr: 'निश्चित' },
    CANCELLED: { en: 'Cancelled', mr: 'रद्द' },
    ACTIVE: { en: 'Active', mr: 'सक्रिय' },
    DEPLETED: { en: 'Depleted', mr: 'संपलेले' },
    COMPLETED: { en: 'Completed', mr: 'पूर्ण' },
    RESCHEDULED: { en: 'Rescheduled', mr: 'पुनर्नियोजित' },
    GROWING: { en: 'Growing', mr: 'वाढ होत आहे' },
    HARVESTED: { en: 'Harvested', mr: 'काढणी पूर्ण' },
    PURCHASED: { en: 'Purchased', mr: 'खरेदी केलेले' },
    NURSERY_PRODUCED: { en: 'Nursery Produced', mr: 'नर्सरी उत्पादित' },
  };
  return map[status]?.[lang] ?? status;
}

export function getProductTypeLabel(type: string, lang: Lang): string {
  if (type in dict) {
    return dict[type as TranslationKey][lang];
  }
  return type;
}
