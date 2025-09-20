import { Clarinet, Tx, Chain, Account, types } from 'https://deno.land/x/clarinet@v1.0.0/index.ts';
import { assertEquals } from 'https://deno.land/std@0.90.0/testing/asserts.ts';

Clarinet.test({
    name: "Ensure that IP can be registered with valid parameters",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        
        const block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("Software Patent"),
                types.ascii("Advanced AI Algorithm for Image Recognition"),
                types.ascii("computer-science"),
                types.some(types.buff(new TextEncoder().encode("hash123456"))),
                types.list([types.ascii("AI"), types.ascii("Machine Learning")]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts.length, 1);
        assertEquals(block.receipts[0].result.expectOk(), types.uint(1));
        
        // Verify the IP was registered
        const getIP = chain.callReadOnlyFn('ip-registration', 'get-ip-record', [types.uint(1)], wallet1.address);
        const ipData = getIP.result.expectSome().expectTuple();
        
        assertEquals(ipData['title'], types.ascii("Software Patent"));
        assertEquals(ipData['owner'], wallet1.address);
        assertEquals(ipData['status'], types.ascii("pending"));
    },
});

Clarinet.test({
    name: "Ensure IP registration fails with invalid parameters",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        
        // Test empty title
        const block1 = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii(""),
                types.ascii("Some description"),
                types.ascii("category"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        assertEquals(block1.receipts[0].result.expectErr(), types.uint(103));
        
        // Test invalid category
        const block2 = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("Valid Title"),
                types.ascii("Description"),
                types.ascii("invalid-category-name-that-is-too-long-to-be-valid"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        assertEquals(block2.receipts[0].result.expectErr(), types.uint(103));
    },
});

Clarinet.test({
    name: "Test IP ownership transfer",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Register IP
        let block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("Test Patent"),
                types.ascii("Test Description"),
                types.ascii("technology"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.uint(1));
        
        // Transfer ownership
        block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'transfer-ownership', [
                types.uint(1),
                types.principal(wallet2.address)
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.bool(true));
        
        // Verify ownership changed
        const getIP = chain.callReadOnlyFn('ip-registration', 'get-ip-record', [types.uint(1)], wallet1.address);
        const ipData = getIP.result.expectSome().expectTuple();
        assertEquals(ipData['owner'], wallet2.address);
    },
});

Clarinet.test({
    name: "Test IP renewal functionality",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        
        // Register IP
        let block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("Renewable Patent"),
                types.ascii("Description"),
                types.ascii("technology"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        // Renew IP
        block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'renew-ip', [
                types.uint(1),
                types.uint(1000) // Extend by 1000 blocks
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.bool(true));
        
        // Verify renewal
        const getIP = chain.callReadOnlyFn('ip-registration', 'get-ip-record', [types.uint(1)], wallet1.address);
        const ipData = getIP.result.expectSome().expectTuple();
        assertEquals(ipData['is-renewed'], types.bool(true));
    },
});

Clarinet.test({
    name: "Test prior art submission",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Register IP
        let block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("Patent with Prior Art"),
                types.ascii("Description"),
                types.ascii("technology"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        // Submit prior art
        block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'submit-prior-art', [
                types.uint(1),
                types.ascii("Existing patent from 1990"),
                types.some(types.buff(new TextEncoder().encode("evidence123")))
            ], wallet2.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.uint(1));
        
        // Verify prior art was submitted
        const getPriorArt = chain.callReadOnlyFn('ip-registration', 'get-prior-art', [types.uint(1), types.uint(1)], wallet2.address);
        const priorArtData = getPriorArt.result.expectSome().expectTuple();
        assertEquals(priorArtData['description'], types.ascii("Existing patent from 1990"));
        assertEquals(priorArtData['submitter'], wallet2.address);
    },
});

Clarinet.test({
    name: "Test admin status update functionality",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const deployer = accounts.get('deployer')!;
        const wallet1 = accounts.get('wallet_1')!;
        
        // Register IP
        let block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("Admin Test Patent"),
                types.ascii("Description"),
                types.ascii("technology"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        // Update status as admin (deployer)
        block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'update-ip-status', [
                types.uint(1),
                types.ascii("approved")
            ], deployer.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectOk(), types.bool(true));
        
        // Verify status updated
        const getIP = chain.callReadOnlyFn('ip-registration', 'get-ip-record', [types.uint(1)], wallet1.address);
        const ipData = getIP.result.expectSome().expectTuple();
        assertEquals(ipData['status'], types.ascii("approved"));
    },
});

Clarinet.test({
    name: "Test unauthorized admin actions fail",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        const wallet2 = accounts.get('wallet_2')!;
        
        // Register IP
        let block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("Test Patent"),
                types.ascii("Description"),
                types.ascii("technology"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        // Try to update status as non-admin
        block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'update-ip-status', [
                types.uint(1),
                types.ascii("approved")
            ], wallet2.address)
        ]);
        
        assertEquals(block.receipts[0].result.expectErr(), types.uint(100));
    },
});

Clarinet.test({
    name: "Test IP search by category",
    async fn(chain: Chain, accounts: Map<string, Account>) {
        const wallet1 = accounts.get('wallet_1')!;
        
        // Register multiple IPs in same category
        let block = chain.mineBlock([
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("AI Patent 1"),
                types.ascii("Description 1"),
                types.ascii("artificial-intelligence"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address),
            Tx.contractCall('ip-registration', 'register-ip', [
                types.ascii("AI Patent 2"),
                types.ascii("Description 2"),
                types.ascii("artificial-intelligence"),
                types.none(),
                types.list([]),
                types.ascii("US")
            ], wallet1.address)
        ]);
        
        assertEquals(block.receipts.length, 2);
        assertEquals(block.receipts[0].result.expectOk(), types.uint(1));
        assertEquals(block.receipts[1].result.expectOk(), types.uint(2));
        
        // Check that both IPs have the same category
        const getIP1 = chain.callReadOnlyFn('ip-registration', 'get-ip-record', [types.uint(1)], wallet1.address);
        const getIP2 = chain.callReadOnlyFn('ip-registration', 'get-ip-record', [types.uint(2)], wallet1.address);
        
        const ip1Data = getIP1.result.expectSome().expectTuple();
        const ip2Data = getIP2.result.expectSome().expectTuple();
        
        assertEquals(ip1Data['category'], types.ascii("artificial-intelligence"));
        assertEquals(ip2Data['category'], types.ascii("artificial-intelligence"));
    },
});