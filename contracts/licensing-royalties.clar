;; Licensing Royalties Contract - Automated royalty distribution for licensed IP usage
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u200))
(define-constant err-unauthorized (err u201))
(define-constant err-license-not-found (err u202))
(define-constant err-invalid-terms (err u203))
(define-constant err-payment-failed (err u204))
(define-constant err-license-expired (err u205))

(define-data-var next-license-id uint u1)
(define-data-var platform-fee-rate uint u250) ;; 2.5%

;; License agreements
(define-map licenses uint {
  ip-id: uint,
  licensor: principal,
  licensee: principal,
  license-type: (string-ascii 32), ;; exclusive, non-exclusive, perpetual, limited
  royalty-rate: uint, ;; in basis points (10000 = 100%)
  upfront-fee: uint,
  minimum-guarantee: uint,
  territory: (list 10 (string-ascii 32)),
  start-date: uint,
  end-date: uint,
  is-active: bool,
  total-usage: uint,
  total-royalties-paid: uint
})

;; Usage tracking
(define-map usage-reports { license-id: uint, report-id: uint } {
  reporting-period: uint,
  usage-amount: uint,
  revenue-generated: uint,
  royalties-owed: uint,
  report-timestamp: uint,
  is-verified: bool,
  verification-evidence: (optional (buff 32))
})

(define-data-var next-report-id uint u1)

;; Royalty payments
(define-map royalty-payments { license-id: uint, payment-id: uint } {
  payment-amount: uint,
  payment-timestamp: uint,
  payment-period: uint,
  late-fee: uint,
  payment-method: (string-ascii 32)
})

(define-data-var next-payment-id uint u1)

;; License compliance tracking
(define-map compliance-records { license-id: uint, record-id: uint } {
  compliance-type: (string-ascii 32),
  status: (string-ascii 16), ;; compliant, violation, pending
  violation-details: (optional (string-ascii 512)),
  remedy-deadline: uint,
  is-resolved: bool
})

;; Revenue sharing agreements
(define-map revenue-shares { license-id: uint, stakeholder: principal } {
  share-percentage: uint,
  minimum-payout: uint,
  total-earned: uint,
  last-payout: uint
})

;; Create license agreement
(define-public (create-license
    (ip-id uint)
    (licensee principal)
    (license-type (string-ascii 32))
    (royalty-rate uint)
    (upfront-fee uint)
    (minimum-guarantee uint)
    (territory (list 10 (string-ascii 32)))
    (duration-blocks uint)
  )
  (let
    (
      (license-id (var-get next-license-id))
      (end-date (+ block-height duration-blocks))
    )
    (asserts! (<= royalty-rate u10000) err-invalid-terms) ;; Max 100%
    (asserts! (> duration-blocks u0) err-invalid-terms)
    (asserts! (not (is-eq tx-sender licensee)) err-invalid-terms)
    
    (map-set licenses license-id {
      ip-id: ip-id,
      licensor: tx-sender,
      licensee: licensee,
      license-type: license-type,
      royalty-rate: royalty-rate,
      upfront-fee: upfront-fee,
      minimum-guarantee: minimum-guarantee,
      territory: territory,
      start-date: block-height,
      end-date: end-date,
      is-active: true,
      total-usage: u0,
      total-royalties-paid: upfront-fee
    })
    
    (var-set next-license-id (+ license-id u1))
    (ok license-id)
  )
)

;; Report usage and calculate royalties
(define-public (report-usage
    (license-id uint)
    (usage-amount uint)
    (revenue-generated uint)
    (verification-evidence (optional (buff 32)))
  )
  (let
    (
      (license-data (unwrap! (map-get? licenses license-id) err-license-not-found))
      (report-id (var-get next-report-id))
      (royalties-owed (/ (* revenue-generated (get royalty-rate license-data)) u10000))
    )
    (asserts! (is-eq tx-sender (get licensee license-data)) err-unauthorized)
    (asserts! (get is-active license-data) err-license-expired)
    (asserts! (< block-height (get end-date license-data)) err-license-expired)
    (asserts! (> usage-amount u0) err-invalid-terms)
    
    ;; Record usage report
    (map-set usage-reports { license-id: license-id, report-id: report-id } {
      reporting-period: block-height,
      usage-amount: usage-amount,
      revenue-generated: revenue-generated,
      royalties-owed: royalties-owed,
      report-timestamp: block-height,
      is-verified: false,
      verification-evidence: verification-evidence
    })
    
    ;; Update license totals
    (map-set licenses license-id (merge license-data {
      total-usage: (+ (get total-usage license-data) usage-amount)
    }))
    
    (var-set next-report-id (+ report-id u1))
    (ok { report-id: report-id, royalties-owed: royalties-owed })
  )
)

;; Process royalty payment
(define-public (pay-royalties (license-id uint) (report-ids (list 10 uint)))
  (let
    (
      (license-data (unwrap! (map-get? licenses license-id) err-license-not-found))
      (payment-id (var-get next-payment-id))
      (owed-calc (calculate-total-owed license-id report-ids))
      (total-owed (get total owed-calc))
      (platform-fee (/ (* total-owed (var-get platform-fee-rate)) u10000))
      (net-payment (- total-owed platform-fee))
    )
    (asserts! (is-eq tx-sender (get licensee license-data)) err-unauthorized)
    (asserts! (> total-owed u0) err-invalid-terms)
    
    ;; Record payment
    (map-set royalty-payments { license-id: license-id, payment-id: payment-id } {
      payment-amount: net-payment,
      payment-timestamp: block-height,
      payment-period: block-height,
      late-fee: u0, ;; Simplified
      payment-method: "stx-transfer"
    })
    
    ;; Update license totals
    (map-set licenses license-id (merge license-data {
      total-royalties-paid: (+ (get total-royalties-paid license-data) total-owed)
    }))
    
    ;; In practice, would transfer STX here: (stx-transfer? net-payment tx-sender (get licensor license-data))
    
    (var-set next-payment-id (+ payment-id u1))
    (ok { payment-id: payment-id, amount-paid: net-payment, platform-fee: platform-fee })
  )
)

;; Calculate total royalties owed for multiple reports
(define-private (calculate-total-owed (license-id uint) (report-ids (list 10 uint)))
  (fold sum-report-royalties report-ids { license-id: license-id, total: u0 })
)

(define-private (sum-report-royalties (report-id uint) (context { license-id: uint, total: uint }))
  {
    license-id: (get license-id context),
    total: (+ (get total context) (get-report-royalties (get license-id context) report-id))
  }
)

(define-private (get-report-royalties (license-id uint) (report-id uint))
  (match (map-get? usage-reports { license-id: license-id, report-id: report-id })
    report-data (get royalties-owed report-data)
    u0
  )
)

;; Verify usage report
(define-public (verify-usage-report (license-id uint) (report-id uint) (is-valid bool))
  (let
    (
      (license-data (unwrap! (map-get? licenses license-id) err-license-not-found))
      (report-data (unwrap! (map-get? usage-reports { license-id: license-id, report-id: report-id }) err-license-not-found))
    )
    (asserts! (is-eq tx-sender (get licensor license-data)) err-unauthorized)
    
    (map-set usage-reports { license-id: license-id, report-id: report-id }
      (merge report-data { is-verified: is-valid })
    )
    
    (ok is-valid)
  )
)

;; Add revenue sharing stakeholder
(define-public (add-revenue-share (license-id uint) (stakeholder principal) (share-percentage uint))
  (let
    (
      (license-data (unwrap! (map-get? licenses license-id) err-license-not-found))
    )
    (asserts! (is-eq tx-sender (get licensor license-data)) err-unauthorized)
    (asserts! (<= share-percentage u10000) err-invalid-terms)
    
    (map-set revenue-shares { license-id: license-id, stakeholder: stakeholder } {
      share-percentage: share-percentage,
      minimum-payout: u100, ;; Minimum STX for payout
      total-earned: u0,
      last-payout: block-height
    })
    
    (ok true)
  )
)

;; Terminate license
(define-public (terminate-license (license-id uint) (reason (string-ascii 256)))
  (let
    (
      (license-data (unwrap! (map-get? licenses license-id) err-license-not-found))
    )
    (asserts! (or 
      (is-eq tx-sender (get licensor license-data))
      (is-eq tx-sender (get licensee license-data))
    ) err-unauthorized)
    
    (map-set licenses license-id (merge license-data { is-active: false }))
    (ok true)
  )
)

;; Record compliance violation
(define-public (record-violation
    (license-id uint)
    (violation-type (string-ascii 32))
    (details (string-ascii 512))
    (remedy-deadline uint)
  )
  (let
    (
      (license-data (unwrap! (map-get? licenses license-id) err-license-not-found))
      (record-id (var-get next-report-id)) ;; Reusing counter for simplicity
    )
    (asserts! (is-eq tx-sender (get licensor license-data)) err-unauthorized)
    
    (map-set compliance-records { license-id: license-id, record-id: record-id } {
      compliance-type: violation-type,
      status: "violation",
      violation-details: (some details),
      remedy-deadline: remedy-deadline,
      is-resolved: false
    })
    
    (ok record-id)
  )
)

;; Read-only functions
(define-read-only (get-license (license-id uint))
  (map-get? licenses license-id)
)

(define-read-only (get-usage-report (license-id uint) (report-id uint))
  (map-get? usage-reports { license-id: license-id, report-id: report-id })
)

(define-read-only (get-royalty-payment (license-id uint) (payment-id uint))
  (map-get? royalty-payments { license-id: license-id, payment-id: payment-id })
)

(define-read-only (get-revenue-share (license-id uint) (stakeholder principal))
  (map-get? revenue-shares { license-id: license-id, stakeholder: stakeholder })
)

(define-read-only (calculate-outstanding-royalties (license-id uint))
  (match (map-get? licenses license-id)
    license-data {
      total-usage: (get total-usage license-data),
      total-paid: (get total-royalties-paid license-data),
      minimum-guarantee: (get minimum-guarantee license-data)
    }
    { total-usage: u0, total-paid: u0, minimum-guarantee: u0 }
  )
)

(define-read-only (is-license-active (license-id uint))
  (match (map-get? licenses license-id)
    license-data (and
      (get is-active license-data)
      (< block-height (get end-date license-data))
    )
    false
  )
)


;; title: licensing-royalties
;; version:
;; summary:
;; description:

;; traits
;;

;; token definitions
;;

;; constants
;;

;; data vars
;;

;; data maps
;;

;; public functions
;;

;; read only functions
;;

;; private functions
;;

