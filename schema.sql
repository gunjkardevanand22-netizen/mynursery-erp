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
      language VARCHAR(16) NOT NULL DEFAULT 'en',
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_users_email (email),
      UNIQUE KEY uq_users_nursery_id_id (nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS nursery_settings (
      id INT PRIMARY KEY,
      nursery_id INT NOT NULL,
      nursery_name VARCHAR(255) NOT NULL DEFAULT 'My Nursery',
      owner_name VARCHAR(255) NOT NULL DEFAULT '',
      mobile VARCHAR(255) NOT NULL DEFAULT '',
      email VARCHAR(255) NOT NULL DEFAULT '',
      address TEXT NOT NULL,
      village VARCHAR(255) NOT NULL DEFAULT '',
      taluka VARCHAR(255) NOT NULL DEFAULT '',
      district VARCHAR(255) NOT NULL DEFAULT '',
      state VARCHAR(255) NOT NULL DEFAULT 'Maharashtra',
      pin_code VARCHAR(32) NOT NULL DEFAULT '',
      gst_number VARCHAR(32) NOT NULL DEFAULT '',
      logo_url VARCHAR(2048) NOT NULL DEFAULT '',
      upi_id VARCHAR(128) NOT NULL DEFAULT '',
      upi_payee_name VARCHAR(255) NOT NULL DEFAULT '',
      invoice_prefix VARCHAR(32) NOT NULL DEFAULT 'INV',
      next_invoice_number INT NOT NULL DEFAULT 1,
      invoice_footer TEXT NOT NULL,
      invoice_terms TEXT NOT NULL,
      default_language VARCHAR(8) NOT NULL DEFAULT 'en',
      date_format VARCHAR(32) NOT NULL DEFAULT 'DD/MM/YYYY',
      currency VARCHAR(8) NOT NULL DEFAULT 'INR',
      low_stock_threshold INT NOT NULL DEFAULT 25,
      reminder_days_before INT NOT NULL DEFAULT 2,
      default_payment_mode VARCHAR(64) NOT NULL DEFAULT 'Cash',
      fifo_default TINYINT(1) NOT NULL DEFAULT 1,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS categories (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_mr VARCHAR(255) NOT NULL DEFAULT '',
      product_type VARCHAR(32) NOT NULL CHECK (product_type IN (
        'SEEDS','SEEDLINGS','READY_PLANTS','GROWING_MATERIALS',
        'FERTILIZERS','CHEMICALS','TRAYS_CONTAINERS','OTHER_MATERIALS'
      )),
      description TEXT NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_categories_nursery_name_type (nursery_id, name, product_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS products (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      product_code VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_mr VARCHAR(255) NOT NULL DEFAULT '',
      category_id INT NOT NULL,
      subcategory VARCHAR(255) NOT NULL DEFAULT '',
      product_type VARCHAR(32) NOT NULL CHECK (product_type IN (
        'SEEDS','SEEDLINGS','READY_PLANTS','GROWING_MATERIALS',
        'FERTILIZERS','CHEMICALS','TRAYS_CONTAINERS','OTHER_MATERIALS'
      )),
      unit VARCHAR(64) NOT NULL DEFAULT 'Piece',
      variety VARCHAR(255) NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      min_stock_level DECIMAL(20,6) NOT NULL DEFAULT 10,
      default_purchase_rate DECIMAL(18,2) NOT NULL DEFAULT 0,
      default_selling_rate DECIMAL(18,2) NOT NULL DEFAULT 0,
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
      alternate_mobile VARCHAR(64) NOT NULL DEFAULT '',
      village VARCHAR(255) NOT NULL DEFAULT '',
      taluka VARCHAR(255) NOT NULL DEFAULT '',
      district VARCHAR(255) NOT NULL DEFAULT '',
      state VARCHAR(255) NOT NULL DEFAULT 'Maharashtra',
      address TEXT NOT NULL,
      gst_number VARCHAR(32) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchases (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      purchase_number VARCHAR(255) NOT NULL,
      purchase_type VARCHAR(64) NOT NULL DEFAULT 'GENERAL' CHECK (purchase_type IN ('GENERAL','PLANT')),
      purchase_date VARCHAR(10) NOT NULL,
      supplier_id INT NOT NULL,
      supplier_invoice_no VARCHAR(255) NOT NULL DEFAULT '',
      supplier_invoice_date VARCHAR(10) NOT NULL DEFAULT '',
      reference_no VARCHAR(255) NOT NULL DEFAULT '',
      transport_details TEXT NOT NULL,
      subtotal DECIMAL(18,2) NOT NULL DEFAULT 0,
      transport_charge DECIMAL(18,2) NOT NULL DEFAULT 0,
      loading_charge DECIMAL(18,2) NOT NULL DEFAULT 0,
      unloading_charge DECIMAL(18,2) NOT NULL DEFAULT 0,
      packaging_charge DECIMAL(18,2) NOT NULL DEFAULT 0,
      other_charges DECIMAL(20,6) NOT NULL DEFAULT 0,
      discount_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      tax_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      total_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      pending_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','PARTIAL','PAID','CANCELLED')),
      rejection_loss_treatment VARCHAR(64) NOT NULL DEFAULT 'ABSORB_COST' CHECK (rejection_loss_treatment IN ('ABSORB_COST','SEPARATE_LOSS')),
      notes TEXT NOT NULL,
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
      mfg_date VARCHAR(10) NOT NULL DEFAULT '',
      expiry_date VARCHAR(10) NOT NULL DEFAULT '',
      lot_number VARCHAR(255) NOT NULL DEFAULT '',
      brand VARCHAR(255) NOT NULL DEFAULT '',
      manufacturer VARCHAR(255) NOT NULL DEFAULT '',
      variety VARCHAR(255) NOT NULL DEFAULT '',
      plant_type VARCHAR(255) NOT NULL DEFAULT '',
      propagation_method VARCHAR(255) NOT NULL DEFAULT '',
      plant_height VARCHAR(64) NOT NULL DEFAULT '',
      plant_age VARCHAR(64) NOT NULL DEFAULT '',
      pot_size VARCHAR(64) NOT NULL DEFAULT '',
      quality_grade VARCHAR(64) NOT NULL DEFAULT '',
      initial_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      available_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      in_use_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      damaged_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      lost_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      rejected_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      unit VARCHAR(64) NOT NULL DEFAULT 'Piece',
      unit_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      selling_price DECIMAL(18,2) NOT NULL DEFAULT 0,
      storage_location VARCHAR(255) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEPLETED','EXPIRED','CANCELLED')),
      notes TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_inventory_batches_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_inventory_batches_purchase_id FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  CONSTRAINT fk_inventory_batches_supplier_id FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  KEY idx_batches_product_source (product_id, source, status),
  KEY idx_batches_expiry (expiry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS seed_packet_configurations (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  product_id INT NOT NULL,
  crop_name VARCHAR(255) NOT NULL,
  brand VARCHAR(255) NOT NULL DEFAULT '',
  packet_weight_g DECIMAL(20,6) NOT NULL,
  seeds_per_packet BIGINT NOT NULL,
  purchase_price_per_packet DECIMAL(18,2) NOT NULL DEFAULT 0,
  supplier_id INT NOT NULL,
  default_expiry_date VARCHAR(10) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_seed_packet_configs_product (nursery_id, product_id, is_active),
  KEY idx_seed_packet_configs_supplier (supplier_id),
  CONSTRAINT fk_seed_packet_configs_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_seed_packet_configs_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_seed_packet_configs_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_seed_packet_configs_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchase_items (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      purchase_id INT NOT NULL,
      product_id INT NOT NULL,
      plant_category VARCHAR(255) NOT NULL DEFAULT '',
      variety VARCHAR(255) NOT NULL DEFAULT '',
      plant_type VARCHAR(255) NOT NULL DEFAULT '',
      propagation_method VARCHAR(255) NOT NULL DEFAULT '',
      plant_height VARCHAR(64) NOT NULL DEFAULT '',
      plant_age VARCHAR(64) NOT NULL DEFAULT '',
      pot_size VARCHAR(64) NOT NULL DEFAULT '',
      root_condition VARCHAR(255) NOT NULL DEFAULT '',
      quality_grade VARCHAR(64) NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      qty_ordered DECIMAL(20,6) NOT NULL DEFAULT 0,
      qty_received DECIMAL(20,6) NOT NULL DEFAULT 0,
      qty_accepted DECIMAL(20,6) NOT NULL DEFAULT 0,
      qty_rejected DECIMAL(20,6) NOT NULL DEFAULT 0,
      qty_damaged DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_qty_ordered DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_qty_received DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_qty_accepted DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_qty_rejected DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_qty_damaged DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_unit VARCHAR(64) NOT NULL DEFAULT '',
      unit_factor DECIMAL(20,6) NOT NULL DEFAULT 1,
      seed_packet_configuration_id INT NULL,
      seed_packet_count INT NOT NULL DEFAULT 0,
      seed_total_count BIGINT NOT NULL DEFAULT 0,
      rate_per_unit DECIMAL(18,2) NOT NULL DEFAULT 0,
      discount DECIMAL(18,2) NOT NULL DEFAULT 0,
      item_total DECIMAL(20,6) NOT NULL DEFAULT 0,
      landed_cost_per_unit DECIMAL(18,2) NOT NULL DEFAULT 0,
      lot_number VARCHAR(255) NOT NULL DEFAULT '',
      batch_number VARCHAR(255) NOT NULL DEFAULT '',
      brand VARCHAR(255) NOT NULL DEFAULT '',
      manufacturer VARCHAR(255) NOT NULL DEFAULT '',
      mfg_date VARCHAR(10) NOT NULL DEFAULT '',
      expiry_date VARCHAR(10) NOT NULL DEFAULT '',
      storage_location VARCHAR(255) NOT NULL DEFAULT '',
      inspection_date VARCHAR(10) NOT NULL DEFAULT '',
      quality_status VARCHAR(64) NOT NULL DEFAULT 'PASSED',
      rejection_reason TEXT NOT NULL,
      inspection_notes TEXT NOT NULL,
      inventory_batch_id INT,
  CONSTRAINT fk_purchase_items_purchase_id FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
  CONSTRAINT fk_purchase_items_product_id FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_purchase_items_seed_packet_config FOREIGN KEY (seed_packet_configuration_id) REFERENCES seed_packet_configurations(id),
  CONSTRAINT fk_purchase_items_inventory_batch_id FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS seed_packet_lots (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  configuration_id INT NOT NULL,
  inventory_batch_id INT NOT NULL,
  purchase_item_id INT NOT NULL,
  packets_purchased INT NOT NULL,
  packet_weight_g DECIMAL(20,6) NOT NULL,
  seeds_per_packet BIGINT NOT NULL,
  purchase_price_per_packet DECIMAL(18,2) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_seed_packet_lot_batch (inventory_batch_id),
  UNIQUE KEY uq_seed_packet_lot_purchase_item (purchase_item_id),
  KEY idx_seed_packet_lots_nursery_config (nursery_id, configuration_id),
  CONSTRAINT fk_seed_packet_lots_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_seed_packet_lots_config FOREIGN KEY (configuration_id) REFERENCES seed_packet_configurations(id),
  CONSTRAINT fk_seed_packet_lots_batch FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id),
  CONSTRAINT fk_seed_packet_lots_purchase_item FOREIGN KEY (purchase_item_id) REFERENCES purchase_items(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS seed_packet_transactions (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  seed_packet_lot_id INT NOT NULL,
  transaction_type VARCHAR(24) NOT NULL,
  seed_count BIGINT NOT NULL DEFAULT 0,
  weight_g DECIMAL(20,6) NOT NULL DEFAULT 0,
  reference_type VARCHAR(32) NOT NULL DEFAULT '',
  reference_id INT NULL,
  notes VARCHAR(512) NOT NULL DEFAULT '',
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_seed_packet_tx_lot (nursery_id, seed_packet_lot_id, id),
  KEY idx_seed_packet_tx_reference (nursery_id, reference_type, reference_id),
  CONSTRAINT fk_seed_packet_tx_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_seed_packet_tx_lot FOREIGN KEY (seed_packet_lot_id) REFERENCES seed_packet_lots(id),
  CONSTRAINT fk_seed_packet_tx_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchase_payments (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      payment_number VARCHAR(255) NOT NULL,
      purchase_id INT NOT NULL,
      supplier_id INT NOT NULL,
      payment_date VARCHAR(10) NOT NULL,
      amount DECIMAL(18,2) NOT NULL,
      payment_mode TEXT NOT NULL,
      idempotency_key VARCHAR(128) NULL,
      reference_no VARCHAR(255) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_purchase_payments_idempotency (nursery_id, idempotency_key),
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
      quantity DECIMAL(20,6) NOT NULL,
      unit_cost DECIMAL(18,2) NOT NULL,
      total_amount DECIMAL(18,2) NOT NULL,
      reason TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED',
      notes TEXT NOT NULL,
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
      quantity DECIMAL(20,6) NOT NULL,
      unit TEXT NOT NULL,
      entered_quantity DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_unit VARCHAR(64) NOT NULL DEFAULT '',
      unit_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      reference_type VARCHAR(64) NOT NULL DEFAULT '',
      reference_id INT,
      user_id INT,
      notes TEXT NOT NULL,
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
      quantity DECIMAL(20,6) NOT NULL,
      reason TEXT NOT NULL,
      notes TEXT NOT NULL,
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
      seed_qty_used DECIMAL(20,6) NOT NULL,
      seed_unit TEXT NOT NULL,
      crop_name TEXT NOT NULL,
      variety VARCHAR(255) NOT NULL DEFAULT '',
      target_product_id INT NOT NULL,
      tray_product_id INT,
      tray_batch_id INT,
      tray_count DECIMAL(20,6) NOT NULL DEFAULT 0,
      seeds_per_tray DECIMAL(20,6) NOT NULL DEFAULT 0,
      total_seeds_used DECIMAL(20,6) NOT NULL DEFAULT 0,
      expected_germination_date VARCHAR(10) NOT NULL DEFAULT '',
      expected_ready_date VARCHAR(10) NOT NULL DEFAULT '',
      actual_ready_date VARCHAR(10) NOT NULL DEFAULT '',
      stage VARCHAR(64) NOT NULL DEFAULT 'Sowing Completed',
      germinated_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      not_germinated_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      germination_rate DECIMAL(9,4) NOT NULL DEFAULT 0,
      healthy_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      weak_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      dead_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      damaged_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      rejected_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      final_ready_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      total_material_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      total_labour_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      total_overhead_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      total_batch_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      cost_per_good_plant DECIMAL(18,2) NOT NULL DEFAULT 0,
      responsible_person VARCHAR(255) NOT NULL DEFAULT '',
      ready_batch_id INT,
      notes TEXT NOT NULL,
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
      quantity_used DECIMAL(20,6) NOT NULL,
      unit TEXT NOT NULL,
      entered_quantity DECIMAL(20,6) NOT NULL DEFAULT 0,
      entered_unit VARCHAR(64) NOT NULL DEFAULT '',
      unit_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      total_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      is_reusable TINYINT(1) NOT NULL DEFAULT 0,
      tray_status VARCHAR(64) NOT NULL DEFAULT 'CONSUMED' CHECK (tray_status IN ('CONSUMED','ISSUED','RETURNED','DAMAGED','LOST')),
      notes TEXT NOT NULL,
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
      quantity_observed DECIMAL(20,6) NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED',
      responsible_person VARCHAR(255) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_batch_activities_production_batch_id FOREIGN KEY (production_batch_id) REFERENCES production_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS labour (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      labour_code VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      mobile VARCHAR(255) NOT NULL,
      address TEXT NOT NULL,
      work_type VARCHAR(255) NOT NULL DEFAULT 'General Nursery Work',
      daily_wage DECIMAL(18,2) NOT NULL DEFAULT 0,
      hourly_rate DECIMAL(18,2) NOT NULL DEFAULT 0,
      joining_date VARCHAR(10) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_labour_nursery_id_id (nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS labour_entries (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      entry_code VARCHAR(255) NOT NULL,
      work_date VARCHAR(10) NOT NULL,
      labour_id INT NOT NULL,
      work_category TEXT NOT NULL,
      work_description TEXT NOT NULL,
      production_batch_id INT,
      days_worked DECIMAL(20,6) NOT NULL DEFAULT 1,
      hours_worked DECIMAL(20,6) NOT NULL DEFAULT 8,
      rate DECIMAL(18,2) NOT NULL DEFAULT 0,
      total_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      pending_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      notes TEXT NOT NULL,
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
      amount DECIMAL(18,2) NOT NULL,
      payment_mode TEXT NOT NULL,
      idempotency_key VARCHAR(128) NULL,
      reference_no VARCHAR(255) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_labour_payments_idempotency (nursery_id, idempotency_key),
  CONSTRAINT fk_labour_payments_labour_id FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_labour_payments_labour_entry_id FOREIGN KEY (labour_entry_id) REFERENCES labour_entries(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS expense_categories (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      name VARCHAR(255) NOT NULL,
      name_mr VARCHAR(255) NOT NULL DEFAULT '',
      is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS expenses (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      expense_code VARCHAR(255) NOT NULL,
      expense_date VARCHAR(10) NOT NULL,
      category_id INT NOT NULL,
      description TEXT NOT NULL,
      amount DECIMAL(18,2) NOT NULL,
      payment_mode TEXT NOT NULL,
      paid_to VARCHAR(255) NOT NULL DEFAULT '',
      reference_no VARCHAR(255) NOT NULL DEFAULT '',
      production_batch_id INT,
      is_direct_batch_cost TINYINT(1) NOT NULL DEFAULT 0,
      notes TEXT NOT NULL,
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
      alternate_mobile VARCHAR(64) NOT NULL DEFAULT '',
      village VARCHAR(255) NOT NULL DEFAULT '',
      taluka VARCHAR(255) NOT NULL DEFAULT '',
      district VARCHAR(255) NOT NULL DEFAULT '',
      state VARCHAR(255) NOT NULL DEFAULT 'Maharashtra',
      full_address TEXT NOT NULL,
      notes TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_farmers_mobile (mobile)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS sales (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      invoice_number VARCHAR(255) NOT NULL,
      invoice_date VARCHAR(10) NOT NULL,
      farmer_id INT NOT NULL,
      subtotal DECIMAL(18,2) NOT NULL DEFAULT 0,
      discount_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      tax_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      total_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      pending_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      payment_status VARCHAR(64) NOT NULL DEFAULT 'PENDING' CHECK (payment_status IN ('PAID','PARTIAL','PENDING','CANCELLED')),
      vehicle_number VARCHAR(64) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      created_by INT,
      booking_id INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sales_farmer_id FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_sales_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  KEY idx_sales_booking (nursery_id, booking_id),
  KEY idx_sales_farmer (farmer_id, invoice_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS sale_items (
      id INT PRIMARY KEY AUTO_INCREMENT,
      nursery_id INT NOT NULL,
      sale_id INT NOT NULL,
      product_id INT NOT NULL,
      inventory_batch_id INT NOT NULL,
      source VARCHAR(32) NOT NULL,
      quantity DECIMAL(20,6) NOT NULL,
      unit TEXT NOT NULL,
      unit_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
      selling_price DECIMAL(18,2) NOT NULL,
      discount DECIMAL(18,2) NOT NULL DEFAULT 0,
      tax_percent DECIMAL(9,4) NOT NULL DEFAULT 0,
      tax_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      line_total DECIMAL(20,6) NOT NULL,
      cogs_total DECIMAL(20,6) NOT NULL DEFAULT 0,
      booking_item_id INT,
      KEY idx_sale_items_booking_item (nursery_id, booking_item_id),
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
      amount DECIMAL(18,2) NOT NULL,
      payment_mode TEXT NOT NULL,
      idempotency_key VARCHAR(128) NULL,
      reference_no VARCHAR(255) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      created_by INT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_payments_idempotency (nursery_id, idempotency_key),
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
      quantity DECIMAL(20,6) NOT NULL,
      `condition` VARCHAR(64) NOT NULL CHECK (`condition` IN ('HEALTHY','DAMAGED','PARTIAL')),
      accepted_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      damaged_qty DECIMAL(20,6) NOT NULL DEFAULT 0,
      refund_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      notes TEXT NOT NULL,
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
      variety VARCHAR(255) NOT NULL DEFAULT '',
      planting_date VARCHAR(10) NOT NULL,
      qty_purchased DECIMAL(20,6) NOT NULL DEFAULT 0,
      qty_planted DECIMAL(20,6) NOT NULL DEFAULT 0,
      field_location VARCHAR(255) NOT NULL DEFAULT '',
      expected_harvest_date VARCHAR(10) NOT NULL,
      expected_harvest_qty VARCHAR(64) NOT NULL DEFAULT '',
      reminder_date VARCHAR(10) NOT NULL,
      actual_harvest_date VARCHAR(10) NOT NULL DEFAULT '',
      actual_harvest_qty VARCHAR(64) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL DEFAULT 'GROWING' CHECK (status IN ('GROWING','HARVESTED','CLOSED')),
      notes TEXT NOT NULL,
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
      status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','RESCHEDULED','CANCELLED')),
      completed_at DATETIME NULL DEFAULT NULL,
      notes TEXT NOT NULL,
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
      actual_harvest_date VARCHAR(10) NOT NULL DEFAULT '',
      actual_harvest_qty VARCHAR(64) NOT NULL DEFAULT '',
      next_follow_up_date VARCHAR(10) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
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
      title_mr VARCHAR(255) NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      message_mr TEXT NOT NULL,
      reference_type VARCHAR(64) NOT NULL DEFAULT '',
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
      details_json TEXT NOT NULL,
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

CREATE TABLE IF NOT EXISTS code_sequences (
  scope_id INT NOT NULL,
  table_name VARCHAR(64) NOT NULL,
  prefix VARCHAR(32) NOT NULL,
  next_sequence BIGINT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (scope_id, table_name, prefix)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS update_history (
  id INT PRIMARY KEY AUTO_INCREMENT,
  from_version VARCHAR(255) NOT NULL,
  to_version VARCHAR(255) NOT NULL,
  status VARCHAR(32) NOT NULL,
  release_notes TEXT NOT NULL,
  package_sha256 VARCHAR(64) NOT NULL DEFAULT '',
  package_path TEXT NOT NULL,
  backup_filename VARCHAR(255) NOT NULL DEFAULT '',
  error_message TEXT NOT NULL,
  started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME NULL,
  INDEX idx_update_history_started (started_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS units (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  abbreviation VARCHAR(32) NOT NULL,
  dimension VARCHAR(32) NOT NULL DEFAULT 'COUNT',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_units_nursery_code (nursery_id, code),
  KEY idx_units_nursery_active (nursery_id, is_active),
  CONSTRAINT fk_units_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS unit_conversions (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  from_unit_id INT NOT NULL,
  to_unit_id INT NOT NULL,
  factor DECIMAL(20,6) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_unit_conversion (nursery_id, from_unit_id, to_unit_id),
  CONSTRAINT fk_unit_conversions_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_unit_conversions_from FOREIGN KEY (from_unit_id) REFERENCES units(id),
  CONSTRAINT fk_unit_conversions_to FOREIGN KEY (to_unit_id) REFERENCES units(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tray_capacity_mappings (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  tray_product_id INT NOT NULL,
  plant_product_id INT NOT NULL,
  capacity DECIMAL(20,6) NOT NULL,
  notes TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tray_capacity (nursery_id, tray_product_id, plant_product_id),
  CONSTRAINT fk_tray_capacity_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_tray_capacity_tray FOREIGN KEY (tray_product_id) REFERENCES products(id),
  CONSTRAINT fk_tray_capacity_plant FOREIGN KEY (plant_product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bookings (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  booking_number VARCHAR(64) NOT NULL,
  farmer_id INT NOT NULL,
  booking_date VARCHAR(10) NOT NULL,
  expected_delivery_date VARCHAR(10) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'CONFIRMED',
  subtotal DECIMAL(18,2) NOT NULL DEFAULT 0,
  discount_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  advance_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL,
  created_by INT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bookings_nursery_number (nursery_id, booking_number),
  KEY idx_bookings_nursery_date_status (nursery_id, booking_date, status),
  CONSTRAINT fk_bookings_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_bookings_farmer FOREIGN KEY (farmer_id) REFERENCES farmers(id),
  CONSTRAINT fk_bookings_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_items (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  booking_id INT NOT NULL,
  product_id INT NOT NULL,
  quantity DECIMAL(20,6) NOT NULL,
  unit VARCHAR(64) NOT NULL,
  stock_quantity DECIMAL(20,6) NOT NULL,
  delivered_quantity DECIMAL(20,6) NOT NULL DEFAULT 0,
  delivered_stock_quantity DECIMAL(20,6) NOT NULL DEFAULT 0,
  unit_price DECIMAL(18,2) NOT NULL DEFAULT 0,
  discount DECIMAL(18,2) NOT NULL DEFAULT 0,
  tax_percent DECIMAL(9,4) NOT NULL DEFAULT 0,
  line_total DECIMAL(20,6) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_booking_items_booking (nursery_id, booking_id),
  CONSTRAINT fk_booking_items_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_booking_items_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_items_product FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_item_allocations (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  booking_item_id INT NOT NULL,
  inventory_batch_id INT NOT NULL,
  quantity_reserved DECIMAL(20,6) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_booking_allocations_item (nursery_id, booking_item_id),
  CONSTRAINT fk_booking_allocations_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_booking_allocations_item FOREIGN KEY (booking_item_id) REFERENCES booking_items(id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_allocations_batch FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_payments (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  booking_id INT NOT NULL,
  payment_code VARCHAR(64) NOT NULL,
  payment_date VARCHAR(10) NOT NULL,
  amount DECIMAL(18,2) NOT NULL,
  applied_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  payment_mode VARCHAR(64) NOT NULL,
  reference_no VARCHAR(255) NOT NULL DEFAULT '',
  notes TEXT NOT NULL,
  created_by INT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_booking_payments_code (nursery_id, payment_code),
  KEY idx_booking_payments_booking (nursery_id, booking_id),
  CONSTRAINT fk_booking_payments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_booking_payments_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_payments_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_deliveries (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  booking_id INT NOT NULL,
  sale_id INT NOT NULL,
  delivery_number VARCHAR(64) NOT NULL,
  delivery_date VARCHAR(10) NOT NULL,
  created_by INT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_booking_delivery_number (nursery_id, delivery_number),
  UNIQUE KEY uq_booking_delivery_sale (nursery_id, sale_id),
  KEY idx_booking_deliveries_booking (nursery_id, booking_id, delivery_date),
  CONSTRAINT fk_booking_deliveries_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_booking_deliveries_booking FOREIGN KEY (booking_id) REFERENCES bookings(id),
  CONSTRAINT fk_booking_deliveries_sale FOREIGN KEY (sale_id) REFERENCES sales(id),
  CONSTRAINT fk_booking_deliveries_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_refunds (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  booking_id INT NOT NULL,
  booking_payment_id INT NOT NULL,
  refund_number VARCHAR(64) NOT NULL,
  refund_date VARCHAR(10) NOT NULL,
  amount DECIMAL(18,2) NOT NULL,
  payment_mode VARCHAR(64) NOT NULL,
  reference_no VARCHAR(255) NOT NULL DEFAULT '',
  notes VARCHAR(512) NOT NULL DEFAULT '',
  created_by INT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_booking_refund_number (nursery_id, refund_number),
  KEY idx_booking_refunds_payment (nursery_id, booking_payment_id),
  KEY idx_booking_refunds_booking (nursery_id, booking_id, refund_date),
  CONSTRAINT fk_booking_refunds_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_booking_refunds_booking FOREIGN KEY (booking_id) REFERENCES bookings(id),
  CONSTRAINT fk_booking_refunds_payment FOREIGN KEY (booking_payment_id) REFERENCES booking_payments(id),
  CONSTRAINT fk_booking_refunds_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tasks (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  task_type VARCHAR(32) NOT NULL,
  custom_type VARCHAR(128) NOT NULL DEFAULT '',
  notes TEXT NOT NULL,
  assigned_to_user_id INT NULL,
  assigned_to_labour_id INT NULL,
  priority VARCHAR(16) NOT NULL DEFAULT 'MEDIUM',
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  due_date VARCHAR(10) NOT NULL,
  recurrence_rule VARCHAR(16) NOT NULL DEFAULT 'NONE',
  recurrence_end_date VARCHAR(10) NULL,
  parent_task_id INT NULL,
  created_by INT NOT NULL,
  completed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tasks_nursery_due_status (nursery_id, due_date, status),
  KEY idx_tasks_assignee_status (nursery_id, assigned_to_user_id, status),
  KEY idx_tasks_labour_status (nursery_id, assigned_to_labour_id, status),
  CONSTRAINT fk_tasks_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_tasks_assigned_user FOREIGN KEY (assigned_to_user_id) REFERENCES users(id),
  CONSTRAINT fk_tasks_assigned_labour FOREIGN KEY (assigned_to_labour_id) REFERENCES labour(id),
  CONSTRAINT fk_tasks_parent FOREIGN KEY (parent_task_id) REFERENCES tasks(id) ON DELETE SET NULL,
  CONSTRAINT fk_tasks_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_comments (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  task_id INT NOT NULL,
  user_id INT NOT NULL,
  comment TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_task_comments_task (nursery_id, task_id, id),
  CONSTRAINT fk_task_comments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_task_comments_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  CONSTRAINT fk_task_comments_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_activity (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  task_id INT NOT NULL,
  actor_user_id INT NOT NULL,
  event_type VARCHAR(32) NOT NULL,
  details VARCHAR(2048) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_task_activity_task (nursery_id, task_id, id),
  CONSTRAINT fk_task_activity_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_task_activity_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  CONSTRAINT fk_task_activity_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_attachments (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  task_id INT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(64) NOT NULL,
  file_size INT NOT NULL,
  image_data MEDIUMBLOB NOT NULL,
  uploaded_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_task_attachments_task (nursery_id, task_id),
  CONSTRAINT fk_task_attachments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_task_attachments_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  CONSTRAINT fk_task_attachments_user FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biometric_devices (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  device_name VARCHAR(128) NOT NULL,
  provider VARCHAR(16) NOT NULL DEFAULT 'CSV',
  device_identifier VARCHAR(128) NOT NULL DEFAULT '',
  location VARCHAR(255) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_biometric_device_identifier (nursery_id, device_identifier),
  KEY idx_biometric_devices_nursery_status (nursery_id, status),
  UNIQUE KEY uq_biometric_devices_nursery_id (nursery_id, id),
  CONSTRAINT fk_biometric_devices_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_biometric_devices_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_biometric_devices_creator_tenant FOREIGN KEY (nursery_id, created_by) REFERENCES users(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biometric_device_mappings (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  device_id INT NOT NULL,
  external_worker_id VARCHAR(128) NOT NULL,
  worker_type VARCHAR(16) NOT NULL,
  staff_user_id INT NULL,
  labour_id INT NULL,
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_biometric_device_worker (nursery_id, device_id, external_worker_id),
  KEY idx_biometric_mapping_staff (nursery_id, staff_user_id),
  KEY idx_biometric_mapping_labour (nursery_id, labour_id),
  CONSTRAINT chk_biometric_mapping_worker CHECK (
    (worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
    (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL)
  ),
  CONSTRAINT fk_biometric_mapping_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_biometric_mapping_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
  CONSTRAINT fk_biometric_mapping_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
  CONSTRAINT fk_biometric_mapping_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_biometric_mapping_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_biometric_mapping_device_tenant FOREIGN KEY (nursery_id, device_id) REFERENCES biometric_devices(nursery_id, id),
  CONSTRAINT fk_biometric_mapping_staff_tenant FOREIGN KEY (nursery_id, staff_user_id) REFERENCES users(nursery_id, id),
  CONSTRAINT fk_biometric_mapping_labour_tenant FOREIGN KEY (nursery_id, labour_id) REFERENCES labour(nursery_id, id),
  CONSTRAINT fk_biometric_mapping_creator_tenant FOREIGN KEY (nursery_id, created_by) REFERENCES users(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_imports (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  device_id INT NULL,
  source_filename VARCHAR(255) NOT NULL DEFAULT '',
  rows_total INT NOT NULL DEFAULT 0,
  imported_rows INT NOT NULL DEFAULT 0,
  skipped_rows INT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'COMPLETED',
  imported_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_attendance_imports_nursery_created (nursery_id, created_at),
  CONSTRAINT fk_attendance_imports_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_attendance_imports_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
  CONSTRAINT fk_attendance_imports_user FOREIGN KEY (imported_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_sync_logs (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  device_id INT NULL,
  import_id INT NULL,
  direction VARCHAR(16) NOT NULL DEFAULT 'IMPORT',
  status VARCHAR(16) NOT NULL,
  processed_count INT NOT NULL DEFAULT 0,
  error_summary TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_attendance_sync_nursery_created (nursery_id, created_at),
  CONSTRAINT fk_attendance_sync_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_attendance_sync_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
  CONSTRAINT fk_attendance_sync_import FOREIGN KEY (import_id) REFERENCES attendance_imports(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS salary_profiles (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  worker_type VARCHAR(16) NOT NULL,
  staff_user_id INT NULL,
  labour_id INT NULL,
  salary_basis VARCHAR(16) NOT NULL,
  rate_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  hourly_rate DECIMAL(18,2) NOT NULL DEFAULT 0,
  working_days_per_month INT NOT NULL DEFAULT 26,
  paid_leave_days_per_month INT NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_salary_profile_staff (nursery_id, staff_user_id),
  UNIQUE KEY uq_salary_profile_labour (nursery_id, labour_id),
  KEY idx_salary_profiles_nursery_type (nursery_id, worker_type),
  CONSTRAINT chk_salary_profiles_worker CHECK (
    (worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
    (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL)
  ),
  CONSTRAINT fk_salary_profiles_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_salary_profiles_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
  CONSTRAINT fk_salary_profiles_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_salary_profiles_staff_tenant FOREIGN KEY (nursery_id, staff_user_id) REFERENCES users(nursery_id, id),
  CONSTRAINT fk_salary_profiles_labour_tenant FOREIGN KEY (nursery_id, labour_id) REFERENCES labour(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_logs (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  worker_type VARCHAR(16) NOT NULL,
  staff_user_id INT NULL,
  labour_id INT NULL,
  attendance_date VARCHAR(10) NOT NULL,
  status VARCHAR(16) NOT NULL,
  check_in DATETIME NULL,
  check_out DATETIME NULL,
  overtime_hours DECIMAL(20,6) NOT NULL DEFAULT 0,
  source VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
  device_id INT NULL,
  external_ref VARCHAR(128) NOT NULL DEFAULT '',
  notes TEXT NOT NULL,
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attendance_staff_day (nursery_id, staff_user_id, attendance_date),
  UNIQUE KEY uq_attendance_labour_day (nursery_id, labour_id, attendance_date),
  KEY idx_attendance_nursery_date (nursery_id, attendance_date, worker_type),
  CONSTRAINT chk_attendance_logs_worker CHECK (
    (worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
    (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL)
  ),
  CONSTRAINT fk_attendance_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_attendance_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
  CONSTRAINT fk_attendance_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_attendance_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
  CONSTRAINT fk_attendance_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_attendance_staff_tenant FOREIGN KEY (nursery_id, staff_user_id) REFERENCES users(nursery_id, id),
  CONSTRAINT fk_attendance_labour_tenant FOREIGN KEY (nursery_id, labour_id) REFERENCES labour(nursery_id, id),
  CONSTRAINT fk_attendance_device_tenant FOREIGN KEY (nursery_id, device_id) REFERENCES biometric_devices(nursery_id, id),
  CONSTRAINT fk_attendance_creator_tenant FOREIGN KEY (nursery_id, created_by) REFERENCES users(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_summary (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  worker_type VARCHAR(16) NOT NULL,
  staff_user_id INT NULL,
  labour_id INT NULL,
  period_month VARCHAR(7) NOT NULL,
  present_days DECIMAL(20,6) NOT NULL DEFAULT 0,
  half_days DECIMAL(20,6) NOT NULL DEFAULT 0,
  leave_days DECIMAL(20,6) NOT NULL DEFAULT 0,
  absent_days DECIMAL(20,6) NOT NULL DEFAULT 0,
  payable_days DECIMAL(20,6) NOT NULL DEFAULT 0,
  overtime_hours DECIMAL(20,6) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attendance_summary_staff (nursery_id, staff_user_id, period_month),
  UNIQUE KEY uq_attendance_summary_labour (nursery_id, labour_id, period_month),
  CONSTRAINT chk_attendance_summary_worker CHECK (
    (worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
    (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL)
  ),
  CONSTRAINT fk_attendance_summary_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_attendance_summary_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
  CONSTRAINT fk_attendance_summary_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_attendance_summary_staff_tenant FOREIGN KEY (nursery_id, staff_user_id) REFERENCES users(nursery_id, id),
  CONSTRAINT fk_attendance_summary_labour_tenant FOREIGN KEY (nursery_id, labour_id) REFERENCES labour(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS salary_records (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  worker_type VARCHAR(16) NOT NULL,
  staff_user_id INT NULL,
  labour_id INT NULL,
  period_month VARCHAR(7) NOT NULL,
  base_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  payable_days DECIMAL(20,6) NOT NULL DEFAULT 0,
  absent_days DECIMAL(20,6) NOT NULL DEFAULT 0,
  overtime_hours DECIMAL(20,6) NOT NULL DEFAULT 0,
  overtime_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  bonus_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  deduction_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  advance_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  gross_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  net_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
  salary_basis_snapshot VARCHAR(16) NOT NULL DEFAULT 'MONTHLY',
  rate_amount_snapshot DECIMAL(18,2) NOT NULL DEFAULT 0,
  hourly_rate_snapshot DECIMAL(18,2) NOT NULL DEFAULT 0,
  working_days_snapshot INT NOT NULL DEFAULT 26,
  paid_leave_days_snapshot INT NOT NULL DEFAULT 0,
  snapshot_available TINYINT(1) NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_salary_record_staff_month (nursery_id, staff_user_id, period_month),
  UNIQUE KEY uq_salary_record_labour_month (nursery_id, labour_id, period_month),
  UNIQUE KEY uq_salary_record_nursery_id (nursery_id, id),
  KEY idx_salary_records_nursery_month_status (nursery_id, period_month, status),
  CONSTRAINT chk_salary_records_worker CHECK (
    (worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
    (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL)
  ),
  CONSTRAINT fk_salary_records_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_salary_records_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
  CONSTRAINT fk_salary_records_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
  CONSTRAINT fk_salary_records_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_salary_records_staff_tenant FOREIGN KEY (nursery_id, staff_user_id) REFERENCES users(nursery_id, id),
  CONSTRAINT fk_salary_records_labour_tenant FOREIGN KEY (nursery_id, labour_id) REFERENCES labour(nursery_id, id),
  CONSTRAINT fk_salary_records_creator_tenant FOREIGN KEY (nursery_id, created_by) REFERENCES users(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS salary_payments (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  salary_record_id INT NOT NULL,
  payment_date VARCHAR(10) NOT NULL,
  amount DECIMAL(18,2) NOT NULL,
  payment_mode VARCHAR(32) NOT NULL,
  idempotency_key VARCHAR(128) NULL,
  reference_no VARCHAR(128) NOT NULL DEFAULT '',
  notes VARCHAR(512) NOT NULL DEFAULT '',
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_salary_payments_idempotency (nursery_id, idempotency_key),
  KEY idx_salary_payments_record (nursery_id, salary_record_id, id),
  CONSTRAINT fk_salary_payments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_salary_payments_record FOREIGN KEY (salary_record_id) REFERENCES salary_records(id),
  CONSTRAINT fk_salary_payments_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_salary_payments_record_tenant FOREIGN KEY (nursery_id, salary_record_id) REFERENCES salary_records(nursery_id, id),
  CONSTRAINT fk_salary_payments_creator_tenant FOREIGN KEY (nursery_id, created_by) REFERENCES users(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS salary_profile_history (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  worker_type VARCHAR(16) NOT NULL,
  staff_user_id INT NULL,
  labour_id INT NULL,
  salary_basis VARCHAR(16) NOT NULL,
  rate_amount DECIMAL(18,2) NOT NULL,
  hourly_rate DECIMAL(18,2) NOT NULL DEFAULT 0,
  working_days_per_month INT NOT NULL,
  paid_leave_days_per_month INT NOT NULL DEFAULT 0,
  change_reason VARCHAR(255) NOT NULL DEFAULT '',
  changed_by INT NOT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_salary_profile_history_worker (nursery_id, worker_type, staff_user_id, labour_id, changed_at),
  CONSTRAINT chk_salary_profile_history_worker CHECK (
    (worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
    (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL)
  ),
  CONSTRAINT fk_salary_profile_history_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_salary_profile_history_staff FOREIGN KEY (nursery_id, staff_user_id) REFERENCES users(nursery_id, id),
  CONSTRAINT fk_salary_profile_history_labour FOREIGN KEY (nursery_id, labour_id) REFERENCES labour(nursery_id, id),
  CONSTRAINT fk_salary_profile_history_actor FOREIGN KEY (nursery_id, changed_by) REFERENCES users(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance_periods (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nursery_id INT NOT NULL,
  period_month CHAR(7) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  verified_by INT NULL,
  verified_at DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attendance_period_nursery_month (nursery_id, period_month),
  CONSTRAINT chk_attendance_period_status CHECK (status IN ('OPEN', 'VERIFIED')),
  CONSTRAINT fk_attendance_period_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
  CONSTRAINT fk_attendance_period_verifier FOREIGN KEY (nursery_id, verified_by) REFERENCES users(nursery_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS publisher_customers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer_code VARCHAR(32) NOT NULL UNIQUE,
  customer_name VARCHAR(255) NOT NULL,
  nursery_name VARCHAR(255) NOT NULL,
  mobile VARCHAR(64) NOT NULL DEFAULT '',
  email VARCHAR(255) NOT NULL DEFAULT '',
  city VARCHAR(255) NOT NULL DEFAULT '',
  notes TEXT NOT NULL,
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
  release_notes TEXT NOT NULL,
  download_url VARCHAR(2048) NOT NULL DEFAULT '',
  package_sha256 VARCHAR(128) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
