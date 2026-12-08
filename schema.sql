CREATE DATABASE IF NOT EXISTS my_nursery
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE my_nursery;

CREATE TABLE IF NOT EXISTS nurseries (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_name VARCHAR(255) NOT NULL,
  owner_name VARCHAR(255) NOT NULL,
  phone VARCHAR(64) NOT NULL DEFAULT '',
  email VARCHAR(255) NOT NULL DEFAULT '',
  village VARCHAR(255) NOT NULL DEFAULT '',
  district VARCHAR(255) NOT NULL DEFAULT '',
  state VARCHAR(255) NOT NULL DEFAULT 'Maharashtra',
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_nurseries_status (status),
  KEY idx_nurseries_district_village (district, village)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NULL,
      name VARCHAR(255) NOT NULL,
      username VARCHAR(255) NOT NULL UNIQUE,
      email VARCHAR(255) NULL,
      mobile VARCHAR(255) NOT NULL,
      password_hash TEXT NOT NULL,
      role VARCHAR(32) NOT NULL DEFAULT 'nursery_user',
      language TEXT NOT NULL DEFAULT ('en'),
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS nursery_settings (
      id INT PRIMARY KEY,
      nursery_id INT NOT NULL,
      nursery_name TEXT NOT NULL DEFAULT ('My Nursery'),
      owner_name TEXT NOT NULL DEFAULT (''),
      mobile VARCHAR(255) NOT NULL DEFAULT (''),
      email VARCHAR(255) NOT NULL DEFAULT (''),
      address TEXT NOT NULL DEFAULT (''),
      village TEXT NOT NULL DEFAULT (''),
      taluka TEXT NOT NULL DEFAULT (''),
      district TEXT NOT NULL DEFAULT (''),
      state TEXT NOT NULL DEFAULT ('Maharashtra'),
      pin_code TEXT NOT NULL DEFAULT (''),
      gst_number TEXT NOT NULL DEFAULT (''),
      logo_url TEXT NOT NULL DEFAULT (''),
      invoice_prefix TEXT NOT NULL DEFAULT ('INV'),
      next_invoice_number INT NOT NULL DEFAULT 1,
      invoice_footer TEXT NOT NULL DEFAULT ('Thank you for choosing our nursery!'),
      invoice_terms TEXT NOT NULL DEFAULT ('Goods once sold will be checked at delivery. Please follow watering & planting care.'),
      default_language TEXT NOT NULL DEFAULT ('en'),
      date_format TEXT NOT NULL DEFAULT ('DD/MM/YYYY'),
      currency TEXT NOT NULL DEFAULT ('INR'),
      low_stock_threshold INT NOT NULL DEFAULT 25,
      reminder_days_before INT NOT NULL DEFAULT 2,
      default_payment_mode TEXT NOT NULL DEFAULT ('Cash'),
      fifo_default TINYINT(1) NOT NULL DEFAULT 1,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS categories (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_mr TEXT NOT NULL DEFAULT (''),
      product_type VARCHAR(32) NOT NULL CHECK (product_type IN (
        'SEEDS','SEEDLINGS','READY_PLANTS','GROWING_MATERIALS',
        'FERTILIZERS','CHEMICALS','TRAYS_CONTAINERS','OTHER_MATERIALS'
      )),
      description TEXT NOT NULL DEFAULT (''),
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_categories_nursery_name_type (nursery_id, name, product_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS products (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      product_code VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_mr TEXT NOT NULL DEFAULT (''),
      category_id INT NOT NULL,
      subcategory TEXT NOT NULL DEFAULT (''),
      product_type VARCHAR(32) NOT NULL CHECK (product_type IN (
        'SEEDS','SEEDLINGS','READY_PLANTS','GROWING_MATERIALS',
        'FERTILIZERS','CHEMICALS','TRAYS_CONTAINERS','OTHER_MATERIALS'
      )),
      unit TEXT NOT NULL DEFAULT ('Piece'),
      variety TEXT NOT NULL DEFAULT (''),
      description TEXT NOT NULL DEFAULT (''),
      min_stock_level DOUBLE NOT NULL DEFAULT 10,
      default_purchase_rate DOUBLE NOT NULL DEFAULT 0,
      default_selling_rate DOUBLE NOT NULL DEFAULT 0,
      is_reusable TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_products_category_id FOREIGN KEY (category_id) REFERENCES categories(id),
  KEY idx_products_type (product_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS suppliers (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      supplier_code VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      mobile VARCHAR(255) NOT NULL,
      alternate_mobile TEXT NOT NULL DEFAULT (''),
      village TEXT NOT NULL DEFAULT (''),
      taluka TEXT NOT NULL DEFAULT (''),
      district TEXT NOT NULL DEFAULT (''),
      state TEXT NOT NULL DEFAULT ('Maharashtra'),
      address TEXT NOT NULL DEFAULT (''),
      gst_number TEXT NOT NULL DEFAULT (''),
      notes TEXT NOT NULL DEFAULT (''),
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchases (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      purchase_number VARCHAR(255) NOT NULL,
      purchase_type VARCHAR(64) NOT NULL DEFAULT ('GENERAL') CHECK (purchase_type IN ('GENERAL','PLANT')),
      purchase_date VARCHAR(10) NOT NULL,
      supplier_id INT NOT NULL,
      supplier_invoice_no TEXT NOT NULL DEFAULT (''),
      supplier_invoice_date TEXT NOT NULL DEFAULT (''),
      reference_no TEXT NOT NULL DEFAULT (''),
      transport_details TEXT NOT NULL DEFAULT (''),
      subtotal DOUBLE NOT NULL DEFAULT 0,
      transport_charge DOUBLE NOT NULL DEFAULT 0,
      loading_charge DOUBLE NOT NULL DEFAULT 0,
      unloading_charge DOUBLE NOT NULL DEFAULT 0,
      packaging_charge DOUBLE NOT NULL DEFAULT 0,
      other_charges DOUBLE NOT NULL DEFAULT 0,
      discount_amount DOUBLE NOT NULL DEFAULT 0,
      tax_amount DOUBLE NOT NULL DEFAULT 0,
      total_amount DOUBLE NOT NULL DEFAULT 0,
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      pending_amount DOUBLE NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT ('CONFIRMED') CHECK (status IN ('CONFIRMED','PARTIAL','PAID','CANCELLED')),
      rejection_loss_treatment VARCHAR(64) NOT NULL DEFAULT ('ABSORB_COST') CHECK (rejection_loss_treatment IN ('ABSORB_COST','SEPARATE_LOSS')),
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_purchases_supplier_id FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_purchases_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  KEY idx_purchases_supplier (supplier_id, purchase_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS inventory_batches (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      batch_code VARCHAR(255) NOT NULL,
      product_id INT NOT NULL,
      source VARCHAR(32) NOT NULL CHECK (source IN ('PURCHASED','NURSERY_PRODUCED','DIRECT')),
      purchase_id INT,
      production_batch_id INT,
      supplier_id INT,
      batch_date VARCHAR(10) NOT NULL,
      mfg_date VARCHAR(10) NOT NULL DEFAULT (''),
      expiry_date VARCHAR(10) NOT NULL DEFAULT (''),
      lot_number TEXT NOT NULL DEFAULT (''),
      brand TEXT NOT NULL DEFAULT (''),
      manufacturer TEXT NOT NULL DEFAULT (''),
      variety TEXT NOT NULL DEFAULT (''),
      plant_type TEXT NOT NULL DEFAULT (''),
      propagation_method TEXT NOT NULL DEFAULT (''),
      plant_height TEXT NOT NULL DEFAULT (''),
      plant_age TEXT NOT NULL DEFAULT (''),
      pot_size TEXT NOT NULL DEFAULT (''),
      quality_grade TEXT NOT NULL DEFAULT (''),
      initial_qty DOUBLE NOT NULL DEFAULT 0,
      available_qty DOUBLE NOT NULL DEFAULT 0,
      in_use_qty DOUBLE NOT NULL DEFAULT 0,
      damaged_qty DOUBLE NOT NULL DEFAULT 0,
      lost_qty DOUBLE NOT NULL DEFAULT 0,
      rejected_qty DOUBLE NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT ('Piece'),
      unit_cost DOUBLE NOT NULL DEFAULT 0,
      selling_price DOUBLE NOT NULL DEFAULT 0,
      storage_location TEXT NOT NULL DEFAULT (''),
      status VARCHAR(32) NOT NULL DEFAULT ('ACTIVE') CHECK (status IN ('ACTIVE','DEPLETED','EXPIRED','CANCELLED')),
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_inventory_batches_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_inventory_batches_purchase_id FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  CONSTRAINT fk_inventory_batches_supplier_id FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  KEY idx_batches_product_source (product_id, source, status),
  KEY idx_batches_expiry (expiry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchase_items (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      purchase_id INT NOT NULL,
      product_id INT NOT NULL,
      plant_category TEXT NOT NULL DEFAULT (''),
      variety TEXT NOT NULL DEFAULT (''),
      plant_type TEXT NOT NULL DEFAULT (''),
      propagation_method TEXT NOT NULL DEFAULT (''),
      plant_height TEXT NOT NULL DEFAULT (''),
      plant_age TEXT NOT NULL DEFAULT (''),
      pot_size TEXT NOT NULL DEFAULT (''),
      root_condition TEXT NOT NULL DEFAULT (''),
      quality_grade TEXT NOT NULL DEFAULT (''),
      description TEXT NOT NULL DEFAULT (''),
      qty_ordered DOUBLE NOT NULL DEFAULT 0,
      qty_received DOUBLE NOT NULL DEFAULT 0,
      qty_accepted DOUBLE NOT NULL DEFAULT 0,
      qty_rejected DOUBLE NOT NULL DEFAULT 0,
      qty_damaged DOUBLE NOT NULL DEFAULT 0,
      rate_per_unit DOUBLE NOT NULL DEFAULT 0,
      discount DOUBLE NOT NULL DEFAULT 0,
      item_total DOUBLE NOT NULL DEFAULT 0,
      landed_cost_per_unit DOUBLE NOT NULL DEFAULT 0,
      lot_number TEXT NOT NULL DEFAULT (''),
      batch_number TEXT NOT NULL DEFAULT (''),
      brand TEXT NOT NULL DEFAULT (''),
      manufacturer TEXT NOT NULL DEFAULT (''),
      mfg_date VARCHAR(10) NOT NULL DEFAULT (''),
      expiry_date VARCHAR(10) NOT NULL DEFAULT (''),
      storage_location TEXT NOT NULL DEFAULT (''),
      inspection_date VARCHAR(10) NOT NULL DEFAULT (''),
      quality_status VARCHAR(64) NOT NULL DEFAULT ('PASSED'),
      rejection_reason TEXT NOT NULL DEFAULT (''),
      inspection_notes TEXT NOT NULL DEFAULT (''),
      inventory_batch_id INT,
  CONSTRAINT fk_purchase_items_purchase_id FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
  CONSTRAINT fk_purchase_items_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_purchase_items_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchase_payments (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      payment_number VARCHAR(255) NOT NULL,
      purchase_id INT NOT NULL,
      supplier_id INT NOT NULL,
      payment_date VARCHAR(10) NOT NULL,
      amount DOUBLE NOT NULL,
      payment_mode TEXT NOT NULL,
      reference_no TEXT NOT NULL DEFAULT (''),
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_purchase_payments_purchase_id FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  CONSTRAINT fk_purchase_payments_supplier_id FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_purchase_payments_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchase_returns (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      return_number VARCHAR(255) NOT NULL,
      purchase_id INT NOT NULL,
      supplier_id INT NOT NULL,
      product_id INT NOT NULL,
      inventory_batch_id INT NOT NULL,
      return_date VARCHAR(10) NOT NULL,
      quantity DOUBLE NOT NULL,
      unit_cost DOUBLE NOT NULL,
      total_amount DOUBLE NOT NULL,
      reason TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT ('COMPLETED'),
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_purchase_returns_purchase_id FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  CONSTRAINT fk_purchase_returns_supplier_id FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_purchase_returns_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_purchase_returns_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id),
  CONSTRAINT fk_purchase_returns_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS stock_transactions (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      tx_code VARCHAR(255) NOT NULL,
      tx_date VARCHAR(10) NOT NULL,
      product_id INT NOT NULL,
      inventory_batch_id INT NOT NULL,
      source VARCHAR(32) NOT NULL,
      tx_type VARCHAR(64) NOT NULL CHECK (tx_type IN (
        'PURCHASE_IN','PRODUCTION_CONSUMPTION','PRODUCTION_OUTPUT',
        'SALES_OUT','SALES_RETURN_IN','PURCHASE_RETURN_OUT',
        'DAMAGE_WASTAGE','MANUAL_ADJUSTMENT','TRANSFER',
        'REUSABLE_TRAY_ISSUE','REUSABLE_TRAY_RETURN'
      )),
      quantity DOUBLE NOT NULL,
      unit TEXT NOT NULL,
      unit_cost DOUBLE NOT NULL DEFAULT 0,
      reference_type TEXT NOT NULL DEFAULT (''),
      reference_id INT,
      user_id INT,
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_stock_transactions_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_stock_transactions_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id),
  CONSTRAINT fk_stock_transactions_user_id FOREIGN KEY (user_id) REFERENCES users(id),
  KEY idx_stock_tx_product (product_id, tx_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      adjustment_code VARCHAR(255) NOT NULL,
      adjustment_date VARCHAR(10) NOT NULL,
      product_id INT NOT NULL,
      inventory_batch_id INT NOT NULL,
      adjustment_type VARCHAR(64) NOT NULL CHECK (adjustment_type IN ('ADD','REDUCE','DAMAGE','WASTAGE','TRAY_RETURN','TRAY_LOST')),
      quantity DOUBLE NOT NULL,
      reason TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT (''),
      user_id INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_stock_adjustments_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_stock_adjustments_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id),
  CONSTRAINT fk_stock_adjustments_user_id FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS production_batches (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      batch_code VARCHAR(255) NOT NULL UNIQUE,
      sowing_date VARCHAR(10) NOT NULL,
      seed_product_id INT NOT NULL,
      seed_batch_id INT NOT NULL,
      seed_qty_used DOUBLE NOT NULL,
      seed_unit TEXT NOT NULL,
      crop_name TEXT NOT NULL,
      variety TEXT NOT NULL DEFAULT (''),
      target_product_id INT NOT NULL,
      tray_product_id INT,
      tray_batch_id INT,
      tray_count DOUBLE NOT NULL DEFAULT 0,
      seeds_per_tray DOUBLE NOT NULL DEFAULT 0,
      total_seeds_used DOUBLE NOT NULL DEFAULT 0,
      expected_germination_date TEXT NOT NULL DEFAULT (''),
      expected_ready_date TEXT NOT NULL DEFAULT (''),
      actual_ready_date TEXT NOT NULL DEFAULT (''),
      stage TEXT NOT NULL DEFAULT ('Sowing Completed'),
      germinated_qty DOUBLE NOT NULL DEFAULT 0,
      not_germinated_qty DOUBLE NOT NULL DEFAULT 0,
      germination_rate DOUBLE NOT NULL DEFAULT 0,
      healthy_qty DOUBLE NOT NULL DEFAULT 0,
      weak_qty DOUBLE NOT NULL DEFAULT 0,
      dead_qty DOUBLE NOT NULL DEFAULT 0,
      damaged_qty DOUBLE NOT NULL DEFAULT 0,
      rejected_qty DOUBLE NOT NULL DEFAULT 0,
      final_ready_qty DOUBLE NOT NULL DEFAULT 0,
      total_material_cost DOUBLE NOT NULL DEFAULT 0,
      total_labour_cost DOUBLE NOT NULL DEFAULT 0,
      total_overhead_cost DOUBLE NOT NULL DEFAULT 0,
      total_batch_cost DOUBLE NOT NULL DEFAULT 0,
      cost_per_good_plant DOUBLE NOT NULL DEFAULT 0,
      responsible_person TEXT NOT NULL DEFAULT (''),
      ready_batch_id INT,
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_production_batches_seed_product_id FOREIGN KEY (seed_product_id) REFERENCES products(id),
  CONSTRAINT fk_production_batches_seed_batch_id FOREIGN KEY (seed_batch_id) REFERENCES inventory_batches(id),
  CONSTRAINT fk_production_batches_target_product_id FOREIGN KEY (target_product_id) REFERENCES products(id),
  CONSTRAINT fk_production_batches_tray_product_id FOREIGN KEY (tray_product_id) REFERENCES products(id),
  CONSTRAINT fk_production_batches_tray_batch_id FOREIGN KEY (tray_batch_id) REFERENCES inventory_batches(id),
  CONSTRAINT fk_production_batches_ready_batch_id FOREIGN KEY (ready_batch_id) REFERENCES inventory_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS production_inputs (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      production_batch_id INT NOT NULL,
      product_id INT NOT NULL,
      inventory_batch_id INT NOT NULL,
      quantity_used DOUBLE NOT NULL,
      unit TEXT NOT NULL,
      unit_cost DOUBLE NOT NULL DEFAULT 0,
      total_cost DOUBLE NOT NULL DEFAULT 0,
      is_reusable TINYINT(1) NOT NULL DEFAULT 0,
      tray_status VARCHAR(64) NOT NULL DEFAULT ('CONSUMED') CHECK (tray_status IN ('CONSUMED','ISSUED','RETURNED','DAMAGED','LOST')),
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_production_inputs_production_batch_id FOREIGN KEY (production_batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
  CONSTRAINT fk_production_inputs_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_production_inputs_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS batch_activities (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      production_batch_id INT NOT NULL,
      activity_date VARCHAR(10) NOT NULL,
      stage TEXT NOT NULL,
      quantity_observed DOUBLE NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT ('COMPLETED'),
      responsible_person TEXT NOT NULL DEFAULT (''),
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_batch_activities_production_batch_id FOREIGN KEY (production_batch_id) REFERENCES production_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS labour (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      labour_code VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      mobile VARCHAR(255) NOT NULL,
      address TEXT NOT NULL DEFAULT (''),
      work_type TEXT NOT NULL DEFAULT ('General Nursery Work'),
      daily_wage DOUBLE NOT NULL DEFAULT 0,
      hourly_rate DOUBLE NOT NULL DEFAULT 0,
      joining_date VARCHAR(10) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT ('ACTIVE') CHECK (status IN ('ACTIVE','INACTIVE')),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS labour_entries (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      entry_code VARCHAR(255) NOT NULL,
      work_date VARCHAR(10) NOT NULL,
      labour_id INT NOT NULL,
      work_category TEXT NOT NULL,
      work_description TEXT NOT NULL DEFAULT (''),
      production_batch_id INT,
      days_worked DOUBLE NOT NULL DEFAULT 1,
      hours_worked DOUBLE NOT NULL DEFAULT 8,
      rate DOUBLE NOT NULL DEFAULT 0,
      total_amount DOUBLE NOT NULL DEFAULT 0,
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      pending_amount DOUBLE NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_labour_entries_labour_id FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_labour_entries_production_batch_id FOREIGN KEY (production_batch_id) REFERENCES production_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS labour_payments (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      payment_code VARCHAR(255) NOT NULL,
      labour_id INT NOT NULL,
      labour_entry_id INT,
      payment_date VARCHAR(10) NOT NULL,
      amount DOUBLE NOT NULL,
      payment_mode TEXT NOT NULL,
      reference_no TEXT NOT NULL DEFAULT (''),
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_labour_payments_labour_id FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_labour_payments_labour_entry_id FOREIGN KEY (labour_entry_id) REFERENCES labour_entries(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS expense_categories (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_mr TEXT NOT NULL DEFAULT (''),
      is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS expenses (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      expense_code VARCHAR(255) NOT NULL,
      expense_date VARCHAR(10) NOT NULL,
      category_id INT NOT NULL,
      description TEXT NOT NULL,
      amount DOUBLE NOT NULL,
      payment_mode TEXT NOT NULL,
      paid_to TEXT NOT NULL DEFAULT (''),
      reference_no TEXT NOT NULL DEFAULT (''),
      production_batch_id INT,
      is_direct_batch_cost TINYINT(1) NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_expenses_category_id FOREIGN KEY (category_id) REFERENCES expense_categories(id),
  CONSTRAINT fk_expenses_production_batch_id FOREIGN KEY (production_batch_id) REFERENCES production_batches(id),
  CONSTRAINT fk_expenses_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  KEY idx_expenses_date (expense_date, category_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS farmers (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      farmer_code VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      mobile VARCHAR(255) NOT NULL,
      alternate_mobile TEXT NOT NULL DEFAULT (''),
      village TEXT NOT NULL DEFAULT (''),
      taluka TEXT NOT NULL DEFAULT (''),
      district TEXT NOT NULL DEFAULT (''),
      state TEXT NOT NULL DEFAULT ('Maharashtra'),
      full_address TEXT NOT NULL DEFAULT (''),
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_farmers_mobile (mobile)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS sales (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      invoice_number VARCHAR(255) NOT NULL,
      invoice_date VARCHAR(10) NOT NULL,
      farmer_id INT NOT NULL,
      subtotal DOUBLE NOT NULL DEFAULT 0,
      discount_amount DOUBLE NOT NULL DEFAULT 0,
      tax_amount DOUBLE NOT NULL DEFAULT 0,
      total_amount DOUBLE NOT NULL DEFAULT 0,
      paid_amount DOUBLE NOT NULL DEFAULT 0,
      pending_amount DOUBLE NOT NULL DEFAULT 0,
      payment_status VARCHAR(64) NOT NULL DEFAULT ('PENDING') CHECK (payment_status IN ('PAID','PARTIAL','PENDING','CANCELLED')),
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sales_farmer_id FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_sales_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  KEY idx_sales_farmer (farmer_id, invoice_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS sale_items (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      sale_id INT NOT NULL,
      product_id INT NOT NULL,
      inventory_batch_id INT NOT NULL,
      source VARCHAR(32) NOT NULL,
      quantity DOUBLE NOT NULL,
      unit TEXT NOT NULL,
      unit_cost DOUBLE NOT NULL DEFAULT 0,
      selling_price DOUBLE NOT NULL,
      discount DOUBLE NOT NULL DEFAULT 0,
      tax_percent DOUBLE NOT NULL DEFAULT 0,
      tax_amount DOUBLE NOT NULL DEFAULT 0,
      line_total DOUBLE NOT NULL,
      cogs_total DOUBLE NOT NULL DEFAULT 0,
  CONSTRAINT fk_sale_items_sale_id FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
  CONSTRAINT fk_sale_items_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_sale_items_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS payments (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      payment_code VARCHAR(255) NOT NULL,
      sale_id INT NOT NULL,
      farmer_id INT NOT NULL,
      payment_date VARCHAR(10) NOT NULL,
      amount DOUBLE NOT NULL,
      payment_mode TEXT NOT NULL,
      reference_no TEXT NOT NULL DEFAULT (''),
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_payments_sale_id FOREIGN KEY (sale_id) REFERENCES sales(id),
  CONSTRAINT fk_payments_farmer_id FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_payments_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS sales_returns (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      return_number VARCHAR(255) NOT NULL,
      sale_id INT NOT NULL,
      farmer_id INT NOT NULL,
      product_id INT NOT NULL,
      inventory_batch_id INT NOT NULL,
      return_date VARCHAR(10) NOT NULL,
      quantity DOUBLE NOT NULL,
      `condition` VARCHAR(64) NOT NULL CHECK (`condition` IN ('HEALTHY','DAMAGED','PARTIAL')),
      accepted_qty DOUBLE NOT NULL DEFAULT 0,
      damaged_qty DOUBLE NOT NULL DEFAULT 0,
      refund_amount DOUBLE NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sales_returns_sale_id FOREIGN KEY (sale_id) REFERENCES sales(id),
  CONSTRAINT fk_sales_returns_farmer_id FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_sales_returns_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_sales_returns_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id),
  CONSTRAINT fk_sales_returns_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS farmer_crops (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      crop_code VARCHAR(255) NOT NULL,
      farmer_id INT NOT NULL,
      sale_id INT,
      crop_name TEXT NOT NULL,
      variety TEXT NOT NULL DEFAULT (''),
      planting_date VARCHAR(10) NOT NULL,
      qty_purchased DOUBLE NOT NULL DEFAULT 0,
      qty_planted DOUBLE NOT NULL DEFAULT 0,
      field_location TEXT NOT NULL DEFAULT (''),
      expected_harvest_date VARCHAR(10) NOT NULL,
      expected_harvest_qty TEXT NOT NULL DEFAULT (''),
      reminder_date VARCHAR(10) NOT NULL,
      actual_harvest_date TEXT NOT NULL DEFAULT (''),
      actual_harvest_qty TEXT NOT NULL DEFAULT (''),
      status VARCHAR(32) NOT NULL DEFAULT ('GROWING') CHECK (status IN ('GROWING','HARVESTED','CLOSED')),
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_farmer_crops_farmer_id FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_farmer_crops_sale_id FOREIGN KEY (sale_id) REFERENCES sales(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS reminders (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      farmer_id INT NOT NULL,
      farmer_crop_id INT NOT NULL,
      reminder_date VARCHAR(10) NOT NULL,
      expected_harvest_date VARCHAR(10) NOT NULL,
      crop_name TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT ('PENDING') CHECK (status IN ('PENDING','COMPLETED','RESCHEDULED','CANCELLED')),
      completed_at DATETIME NULL DEFAULT NULL,
      notes TEXT NOT NULL DEFAULT (''),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_reminders_farmer_id FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_reminders_farmer_crop_id FOREIGN KEY (farmer_crop_id) REFERENCES farmer_crops(id) ON DELETE CASCADE,
  KEY idx_reminders_date_status (reminder_date, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS follow_up_logs (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      reminder_id INT,
      farmer_id INT NOT NULL,
      farmer_crop_id INT,
      follow_up_date VARCHAR(10) NOT NULL,
      action_taken TEXT NOT NULL,
      actual_harvest_date TEXT NOT NULL DEFAULT (''),
      actual_harvest_qty TEXT NOT NULL DEFAULT (''),
      next_follow_up_date TEXT NOT NULL DEFAULT (''),
      notes TEXT NOT NULL DEFAULT (''),
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_follow_up_logs_reminder_id FOREIGN KEY (reminder_id) REFERENCES reminders(id),
  CONSTRAINT fk_follow_up_logs_farmer_id FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_follow_up_logs_farmer_crop_id FOREIGN KEY (farmer_crop_id) REFERENCES farmer_crops(id),
  CONSTRAINT fk_follow_up_logs_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS notifications (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      notif_key VARCHAR(255) NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      title_mr TEXT NOT NULL DEFAULT (''),
      message TEXT NOT NULL,
      message_mr TEXT NOT NULL DEFAULT (''),
      reference_type TEXT NOT NULL DEFAULT (''),
      reference_id INT,
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NULL,
      user_id INT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INT,
      summary TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT ('{}'),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_logs_user_id FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS backups (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NULL,
      filename VARCHAR(255) NOT NULL,
      size_bytes INT NOT NULL DEFAULT 0,
      backup_type VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
      sha256 VARCHAR(64) NOT NULL DEFAULT '',
      verified TINYINT(1) NOT NULL DEFAULT 0,
      notes TEXT NOT NULL,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_backups_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS installation_meta (
  meta_key VARCHAR(255) PRIMARY KEY,
  meta_value TEXT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  checksum VARCHAR(16) NOT NULL,
  applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS update_history (
  id INT PRIMARY KEY AUTO_INCREMENT,
  from_version VARCHAR(255) NOT NULL,
  to_version VARCHAR(255) NOT NULL,
  status VARCHAR(32) NOT NULL,
  release_notes TEXT NOT NULL DEFAULT (''),
  package_sha256 VARCHAR(64) NOT NULL DEFAULT '',
  package_path TEXT NOT NULL DEFAULT (''),
  backup_filename VARCHAR(255) NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT (''),
  started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME NULL,
  INDEX idx_update_history_started (started_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS publisher_customers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer_code VARCHAR(32) NOT NULL UNIQUE,
  customer_name VARCHAR(255) NOT NULL,
  nursery_name VARCHAR(255) NOT NULL,
  mobile VARCHAR(64) NOT NULL DEFAULT '',
  email VARCHAR(255) NOT NULL DEFAULT '',
  city VARCHAR(255) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT (''),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS publisher_licenses (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  license_id VARCHAR(64) NOT NULL UNIQUE,
  customer_id BIGINT UNSIGNED NOT NULL,
  edition VARCHAR(32) NOT NULL DEFAULT 'PRO',
  status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  issued_at DATETIME NOT NULL,
  activation_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  max_devices INT NOT NULL DEFAULT 1,
  installation_ids_json LONGTEXT NOT NULL,
  min_app_version VARCHAR(64) NOT NULL DEFAULT '1.0.0',
  max_app_version VARCHAR(64) NOT NULL DEFAULT '1.x',
  reissue_of VARCHAR(64),
  license_key LONGTEXT NOT NULL,
  payload_json LONGTEXT NOT NULL,
  signature VARCHAR(256) NOT NULL,
  revoked_at DATETIME NULL,
  revoke_reason VARCHAR(2000) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT publisher_licenses_customer_fk
    FOREIGN KEY (customer_id) REFERENCES publisher_customers(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS publisher_software_versions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  version VARCHAR(64) NOT NULL UNIQUE,
  release_date DATE NOT NULL,
  release_notes TEXT NOT NULL DEFAULT (''),
  download_url VARCHAR(2048) NOT NULL DEFAULT '',
  package_sha256 VARCHAR(128) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
