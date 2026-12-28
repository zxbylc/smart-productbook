-- 账号
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      passwordHash TEXT NOT NULL,
      passwordSalt TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','viewer')),
      createdAt INTEGER NOT NULL
    );

    -- 分类（五级树）
    CREATE TABLE categories (
      id TEXT PRIMARY KEY,
      parentId TEXT REFERENCES categories(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL
    );

    -- 产品
    CREATE TABLE products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      modelCode TEXT NOT NULL,
      productNo TEXT,
      intro TEXT NOT NULL DEFAULT '',
      categoryId TEXT REFERENCES categories(id) ON DELETE SET NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      coverAssetId TEXT,
      mainModelVersionId TEXT,
      downloadPolicy TEXT NOT NULL DEFAULT 'forbidden'
        CHECK (downloadPolicy IN ('forbidden','password','direct')),
      passwordHash TEXT,
      passwordSalt TEXT,
      internalNote TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft','review','published','archived')),
      revision INTEGER NOT NULL DEFAULT 1,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      createdBy TEXT NOT NULL DEFAULT ''
    );

    -- 模型版本
    CREATE TABLE model_versions (
      id TEXT PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      sourceAssetId TEXT NOT NULL,
      glbAssetId TEXT,
      assemblyAssetId TEXT,
      reportAssetId TEXT,
      thumbnailAssetId TEXT,
      convertStatus TEXT NOT NULL DEFAULT 'queued',
      sourceSha256 TEXT NOT NULL,
      assemblyJson TEXT,
      unitSource TEXT,
      unitToMm REAL,
      unitInferred INTEGER NOT NULL DEFAULT 0,
      bboxJson TEXT,
      statsJson TEXT,
      engineName TEXT NOT NULL DEFAULT '',
      engineVersion TEXT NOT NULL DEFAULT '',
      error TEXT,
      isCurrent INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      convertedAt INTEGER
    );

    -- 资产
    CREATE TABLE assets (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      originalName TEXT NOT NULL,
      ext TEXT NOT NULL,
      size INTEGER NOT NULL,
      mime TEXT NOT NULL DEFAULT '',
      sha256 TEXT NOT NULL,
      storageRelPath TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      createdBy TEXT NOT NULL DEFAULT ''
    );

    -- 参数模板
    CREATE TABLE parameter_definitions (
      id TEXT PRIMARY KEY,
      categoryId TEXT REFERENCES categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL CHECK (type IN ('number','text','select')),
      "group" TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0,
      required INTEGER NOT NULL DEFAULT 0,
      min REAL,
      max REAL,
      options TEXT
    );

    -- 产品参数值
    CREATE TABLE product_parameters (
      id TEXT PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      defId TEXT,
      name TEXT NOT NULL,
      valueText TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      "group" TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );

    -- 价格修订历史
    CREATE TABLE price_revisions (
      id TEXT PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      priceType TEXT NOT NULL CHECK (priceType IN ('fixed','starting','range','inquiry')),
      amountMinor INTEGER,
      amountMaxMinor INTEGER,
      currency TEXT NOT NULL DEFAULT 'CNY',
      priceUnit TEXT NOT NULL DEFAULT '',
      taxInclusive INTEGER NOT NULL DEFAULT 1,
      configDesc TEXT NOT NULL DEFAULT '',
      validFrom TEXT,
      validTo TEXT,
      reason TEXT NOT NULL DEFAULT '',
      changedBy TEXT NOT NULL DEFAULT '',
      isCurrent INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL
    );

    -- 非标案例
    CREATE TABLE project_cases (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      coverAssetId TEXT,
      industry TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      customerRequirement TEXT NOT NULL DEFAULT '',
      engineeringDifficulty TEXT NOT NULL DEFAULT '',
      solution TEXT NOT NULL DEFAULT '',
      deliveryContent TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL DEFAULT '',
      videoAssetId TEXT,
      onlineVideoUrl TEXT,
      modelVersionId TEXT,
      sort INTEGER NOT NULL DEFAULT 0,
      publishStatus TEXT NOT NULL DEFAULT 'draft',
      demoFlag INTEGER NOT NULL DEFAULT 0,
      publicCustomerName INTEGER NOT NULL DEFAULT 0,
      publicSitePhotos INTEGER NOT NULL DEFAULT 0,
      publicDrawings INTEGER NOT NULL DEFAULT 0,
      internalNote TEXT NOT NULL DEFAULT '',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );

    -- 案例媒体
    CREATE TABLE case_media (
      id TEXT PRIMARY KEY,
      caseId TEXT NOT NULL REFERENCES project_cases(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('image','video','public_file')),
      assetId TEXT,
      onlineUrl TEXT,
      onlineOnly INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0,
      downloadable INTEGER NOT NULL DEFAULT 0
    );

    -- 案例-产品关联
    CREATE TABLE case_product_relations (
      id TEXT PRIMARY KEY,
      caseId TEXT NOT NULL REFERENCES project_cases(id) ON DELETE CASCADE,
      productId TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      sort INTEGER NOT NULL DEFAULT 0
    );

    -- 公司资料（单行）
    CREATE TABLE company_profile (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      brandLogoAssetId TEXT,
      intro TEXT NOT NULL DEFAULT '',
      serviceScope TEXT NOT NULL DEFAULT '',
      capabilities TEXT NOT NULL DEFAULT '',
      qualificationAssetIds TEXT NOT NULL DEFAULT '[]',
      contactPhone TEXT NOT NULL DEFAULT '',
      contactEmail TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      publicFields TEXT NOT NULL DEFAULT '[]',
      updatedAt INTEGER NOT NULL
    );

    -- 发布
    CREATE TABLE publications (
      id TEXT PRIMARY KEY,
      scopeType TEXT NOT NULL,
      scopeJson TEXT NOT NULL DEFAULT '{}',
      optionsJson TEXT NOT NULL DEFAULT '{}',
      title TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      outputPath TEXT,
      outputZipPath TEXT,
      contentPbookPath TEXT,
      sizeBytes INTEGER NOT NULL DEFAULT 0,
      contentHash TEXT,
      signature TEXT,
      publicKeyId TEXT,
      status TEXT NOT NULL DEFAULT 'building',
      channel TEXT NOT NULL DEFAULT 'offline',
      productCount INTEGER NOT NULL DEFAULT 0,
      caseCount INTEGER NOT NULL DEFAULT 0,
      createdBy TEXT NOT NULL DEFAULT '',
      createdAt INTEGER NOT NULL,
      finishedAt INTEGER,
      error TEXT
    );

    CREATE TABLE publication_items (
      id TEXT PRIMARY KEY,
      publicationId TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      refId TEXT NOT NULL,
      versionRefJson TEXT NOT NULL DEFAULT '{}',
      finalPolicy TEXT NOT NULL DEFAULT 'forbidden',
      relaxed INTEGER NOT NULL DEFAULT 0,
      includedAssetsJson TEXT NOT NULL DEFAULT '[]'
    );

    -- 分享
    CREATE TABLE shares (
      id TEXT PRIMARY KEY,
      tokenHash TEXT NOT NULL UNIQUE,
      publicationId TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      scopeType TEXT NOT NULL,
      accessPasswordHash TEXT,
      accessPasswordSalt TEXT,
      expiresAt INTEGER,
      status TEXT NOT NULL DEFAULT 'active',
      visitCount INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      revokedAt INTEGER,
      createdBy TEXT NOT NULL DEFAULT ''
    );

    -- 下载授权
    CREATE TABLE download_grants (
      id TEXT PRIMARY KEY,
      shareId TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
      productId TEXT NOT NULL,
      modelVersionId TEXT NOT NULL,
      grantedAt INTEGER NOT NULL,
      expiresAt INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      constraintsJson TEXT NOT NULL DEFAULT '{}'
    );

    -- 审计日志
    CREATE TABLE audit_logs (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      objectType TEXT NOT NULL DEFAULT '',
      objectId TEXT NOT NULL DEFAULT '',
      beforeJson TEXT,
      afterJson TEXT,
      at INTEGER NOT NULL,
      result TEXT NOT NULL DEFAULT 'success' CHECK (result IN ('success','denied','failed'))
    );

    -- 转换任务
    CREATE TABLE conversion_tasks (
      id TEXT PRIMARY KEY,
      productId TEXT,
      mode TEXT NOT NULL DEFAULT 'new',
      sourcePaths TEXT NOT NULL DEFAULT '[]',
      phase TEXT NOT NULL DEFAULT 'queued',
      message TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      cancelRequested INTEGER NOT NULL DEFAULT 0,
      workerPid INTEGER,
      logPath TEXT,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );

    -- 导出任务
    CREATE TABLE export_tasks (
      id TEXT PRIMARY KEY,
      publicationId TEXT NOT NULL,
      phase TEXT NOT NULL DEFAULT 'queued',
      progress INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '',
      cancelRequested INTEGER NOT NULL DEFAULT 0,
      tempDir TEXT,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );

    -- 备份记录
    CREATE TABLE backup_records (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      sizeBytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      dbVersion INTEGER NOT NULL,
      createdAt INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT ''
    );

    -- 缺口表：设置键值
    CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- 缺口表：产品说明书挂载
    CREATE TABLE product_documents (
      id TEXT PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      assetId TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'pdf',
      version TEXT NOT NULL DEFAULT '',
      lang TEXT NOT NULL DEFAULT '',
      downloadable INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0
    );

    -- 缺口表：产品海报挂载
    CREATE TABLE product_posters (
      id TEXT PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      assetId TEXT NOT NULL,
      downloadable INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0
    );

    -- 索引
    CREATE INDEX idx_products_category ON products(categoryId);
    CREATE UNIQUE INDEX uq_products_modelCode ON products(modelCode);
    CREATE INDEX idx_products_status ON products(status);
    CREATE INDEX idx_products_updatedAt ON products(updatedAt DESC);
    CREATE INDEX idx_modelversions_product ON model_versions(productId);
    CREATE INDEX idx_modelversions_status ON model_versions(convertStatus);
    CREATE INDEX idx_prices_product_current ON price_revisions(productId, isCurrent);
    CREATE INDEX idx_assets_sha ON assets(sha256);
    CREATE INDEX idx_assets_kind ON assets(kind);
    CREATE INDEX idx_prodparams_product ON product_parameters(productId);
    CREATE INDEX idx_paramdefs_category ON parameter_definitions(categoryId);
    CREATE INDEX idx_case_media_case ON case_media(caseId);
    CREATE INDEX idx_case_rel_case ON case_product_relations(caseId);
    CREATE INDEX idx_case_rel_product ON case_product_relations(productId);
    CREATE INDEX idx_pubitems_pub ON publication_items(publicationId);
    CREATE INDEX idx_shares_pub ON shares(publicationId);
    CREATE INDEX idx_grants_share ON download_grants(shareId);
    CREATE INDEX idx_documents_product ON product_documents(productId);
    CREATE INDEX idx_posters_product ON product_posters(productId);
    CREATE INDEX idx_audit_at ON audit_logs(at DESC);
ALTER TABLE products ADD COLUMN contactsJson TEXT NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN displayName TEXT;
ALTER TABLE users ADD COLUMN avatarFile TEXT;
ALTER TABLE users ADD COLUMN lastLoginAt INTEGER;
ALTER TABLE assets ADD COLUMN backend_id TEXT;
