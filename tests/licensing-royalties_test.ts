import { Clarinet, Tx, Chain, Account, types } from 'https://deno.land/x/clarinet@v1.0.0/index.ts';
import { assertEquals } from 'https://deno.land/std@0.90.0/testing/asserts.ts';

Clarinet.test({
    name: "Ensure license can be created with valid parameters",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        const block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1), // ip-id
                types.principal(wallet2.address), // licensee
                types.ascii("exclusive"),
                types.uint(1000), // 10% royalty rate
                types.uint(50000), // upfront fee
                types.uint(100000), // minimum guarantee
                types.list([types.ascii("US"), types.ascii("Canada")]),
                types.uint(1000) // duration in blocks
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts.length, 1);
        assertEquals(block.receipts[0].result.expectOk(), types.uint(1));
        
        // Verify the license was created
        const getLicense = chain.callReadOnlyFn('licensing-royalties', 'get-license', [types.uint(1)], wallet1.address);
        const licenseData = getLicense.result.expectSome().expectTuple();
        
        assertEquals(licenseData['ip-id'], types.uint(1));
        assertEquals(licenseData['licensor'], wallet1.address);
        assertEquals(licenseData['licensee'], wallet2.address);
        assertEquals(licenseData['license-type'], types.ascii("exclusive"));
        assertEquals(licenseData['royalty-rate'], types.uint(1000));
        assertEquals(licenseData['is-active'], types.bool(true));
    },
});

Clarinet.test({
    name: "Ensure license creation fails with invalid parameters",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Test royalty rate over 100%
        const block1 = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("exclusive"),
                types.uint(15000), // 150% - invalid
                types.uint(50000),
                types.uint(100000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        assertEquals(block1.receipts[0].result.expectErr(), types.uint(203));
        
        // Test zero duration
        const block2 = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("exclusive"),
                types.uint(1000),
                types.uint(50000),
                types.uint(100000),
                types.list([types.ascii("US")]),
                types.uint(0) // Invalid duration
            ], wallet1.address)
        ]);
        
        assertEquals(block2.receipts[0].result.expectErr(), types.uint(203));
        
        // Test self-licensing
        const block3 = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet1.address), // Same as licensor
                types.ascii("exclusive"),
                types.uint(1000),
                types.uint(50000),
                types.uint(100000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        assertEquals(block3.receipts[0].result.expectErr(), types.uint(203));
    },
});

Clarinet.test({
    name: "Test usage reporting and royalty calculation",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Create license first
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("non-exclusive"),
                types.uint(1000), // 10% royalty rate
                types.uint(10000),
                types.uint(50000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.uint(1));
        
        // Report usage as licensee
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'report-usage', [
                types.uint(1),
                types.uint(1000), // usage amount
                types.uint(100000), // revenue generated
                types.some(types.buff(new TextEncoder().encode("evidence")))
            ], wallet2.address)
        ]);
        
        const result = block.receipts[0].result.expectOk().expectTuple();
        assertEquals(result['report-id'], types.uint(1));
        assertEquals(result['royalties-owed'], types.uint(10000)); // 10% of 100,000
        
        // Verify usage report
        const getReport = chain.callReadOnlyFn('licensing-royalties', 'get-usage-report', [types.uint(1), types.uint(1)], wallet2.address);
        const reportData = getReport.result.expectSome().expectTuple();
        assertEquals(reportData['usage-amount'], types.uint(1000));
        assertEquals(reportData['revenue-generated'], types.uint(100000));
        assertEquals(reportData['royalties-owed'], types.uint(10000));
        assertEquals(reportData['is-verified'], types.bool(false));
    },
});

Clarinet.test({
    name: "Test unauthorized usage reporting fails",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        const wallet3 = accounts.get('wallet_3')!;
        
        // Create license
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("exclusive"),
                types.uint(500),
                types.uint(10000),
                types.uint(50000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        // Try to report usage as unauthorized user
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'report-usage', [
                types.uint(1),
                types.uint(1000),
                types.uint(50000),
                types.none()
            ], wallet3.address) // Unauthorized user
        ]);
        
        assertEquals(block.receipts[0].result.expectErr(), types.uint(201));
    },
});

Clarinet.test({
    name: "Test royalty payment processing",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Create license and report usage
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("non-exclusive"),
                types.uint(2000), // 20% royalty rate
                types.uint(5000),
                types.uint(25000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        // Report usage
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'report-usage', [
                types.uint(1),
                types.uint(500),
                types.uint(50000), // Revenue
                types.none()
            ], wallet2.address)
        ]);
        
        // Pay royalties
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'pay-royalties', [
                types.uint(1),
                types.list([types.uint(1)]) // Report IDs to pay for
            ], wallet2.address)
        ]);
        
        const result = block.receipts[0].result.expectOk().expectTuple();
        assertEquals(result['payment-id'], types.uint(1));
        // Platform fee of 2.5% should be deducted: 10,000 - 250 = 9,750
        assertEquals(result['amount-paid'], types.uint(9750));
        assertEquals(result['platform-fee'], types.uint(250));
        
        // Verify payment record
        const getPayment = chain.callReadOnlyFn('licensing-royalties', 'get-royalty-payment', [types.uint(1), types.uint(1)], wallet2.address);
        const paymentData = getPayment.result.expectSome().expectTuple();
        assertEquals(paymentData['payment-amount'], types.uint(9750));
        assertEquals(paymentData['payment-method'], types.ascii("stx-transfer"));
    },
});

Clarinet.test({
    name: "Test usage report verification by licensor",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Create license and report usage
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("exclusive"),
                types.uint(1500),
                types.uint(10000),
                types.uint(50000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address),
            Tx.contractCall('licensing-royalties', 'report-usage', [
                types.uint(1),
                types.uint(750),
                types.uint(40000),
                types.none()
            ], wallet2.address)
        ]);
        
        // Verify usage report as licensor
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'verify-usage-report', [
                types.uint(1),
                types.uint(1),
                types.bool(true) // Mark as valid
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.bool(true));
        
        // Check verification status
        const getReport = chain.callReadOnlyFn('licensing-royalties', 'get-usage-report', [types.uint(1), types.uint(1)], wallet1.address);
        const reportData = getReport.result.expectSome().expectTuple();
        assertEquals(reportData['is-verified'], types.bool(true));
    },
});

Clarinet.test({
    name: "Test revenue sharing functionality",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        const wallet3 = accounts.get('wallet_3')!;
        
        // Create license
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("non-exclusive"),
                types.uint(1000),
                types.uint(5000),
                types.uint(30000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        // Add revenue sharing stakeholder
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'add-revenue-share', [
                types.uint(1),
                types.principal(wallet3.address),
                types.uint(2500) // 25% share
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.bool(true));
        
        // Verify revenue share was added
        const getRevShare = chain.callReadOnlyFn('licensing-royalties', 'get-revenue-share', [types.uint(1), types.principal(wallet3.address)], wallet1.address);
        const revShareData = getRevShare.result.expectSome().expectTuple();
        assertEquals(revShareData['share-percentage'], types.uint(2500));
        assertEquals(revShareData['minimum-payout'], types.uint(100));
        assertEquals(revShareData['total-earned'], types.uint(0));
    },
});

Clarinet.test({
    name: "Test license termination",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Create license
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("exclusive"),
                types.uint(1000),
                types.uint(8000),
                types.uint(40000),
                types.list([types.ascii("US")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        // Verify license is active
        let isActive = chain.callReadOnlyFn('licensing-royalties', 'is-license-active', [types.uint(1)], wallet1.address);
        assertEquals(isActive.result, types.bool(true));
        
        // Terminate license as licensor
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'terminate-license', [
                types.uint(1),
                types.ascii("Breach of contract")
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.bool(true));
        
        // Verify license is no longer active
        const getLicense = chain.callReadOnlyFn('licensing-royalties', 'get-license', [types.uint(1)], wallet1.address);
        const licenseData = getLicense.result.expectSome().expectTuple();
        assertEquals(licenseData['is-active'], types.bool(false));
    },
});

Clarinet.test({
    name: "Test compliance violation recording",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Create license
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("non-exclusive"),
                types.uint(800),
                types.uint(6000),
                types.uint(35000),
                types.list([types.ascii("US"), types.ascii("EU")]),
                types.uint(1000)
            ], wallet1.address)
        ]);
        
        // Record violation as licensor
        const futureDeadline = 1500; // blocks in the future
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'record-violation', [
                types.uint(1),
                types.ascii("territory-breach"),
                types.ascii("Licensee used IP outside authorized territory"),
                types.uint(futureDeadline)
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.uint(1));
    },
});

Clarinet.test({
    name: "Test outstanding royalties calculation",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Create license
        let block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'create-license', [
                types.uint(1),
                types.principal(wallet2.address),
                types.ascii("exclusive"),
                types.uint(1200),
                types.uint(7500), // Upfront fee
                types.uint(60000), // Minimum guarantee
                types.list([types.ascii("Global")]),
                types.uint(2000)
            ], wallet1.address)
        ]);
        
        // Report some usage
        block = chain.mineBlock([
            Tx.contractCall('licensing-royalties', 'report-usage', [
                types.uint(1),
                types.uint(2000),
                types.uint(80000),
                types.none()
            ], wallet2.address)
        ]);
        
        // Calculate outstanding royalties
        const outstanding = chain.callReadOnlyFn('licensing-royalties', 'calculate-outstanding-royalties', [types.uint(1)], wallet1.address);
        const outstandingData = outstanding.result.expectTuple();
        
        assertEquals(outstandingData['total-usage'], types.uint(2000));
        assertEquals(outstandingData['total-paid'], types.uint(7500)); // Just upfront fee so far
        assertEquals(outstandingData['minimum-guarantee'], types.uint(60000));
    },
});