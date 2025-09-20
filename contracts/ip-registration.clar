;; IP Registration Contract - Immutable registration system for intellectual property
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-unauthorized (err u101))
(define-constant err-ip-exists (err u102))
(define-constant err-ip-not-found (err u103))
(define-constant err-invalid-data (err u104))

(define-data-var next-ip-id uint u1)
(define-data-var registration-fee uint u1000)

;; IP Registration records
(define-map ip-registrations uint {
  title: (string-ascii 256),
  description: (string-ascii 1024),
  ip-type: (string-ascii 32), ;; patent, trademark, copyright, trade-secret
  owner: principal,
  creation-timestamp: uint,
  registration-timestamp: uint,
  content-hash: (buff 32),
  metadata-uri: (optional (string-ascii 256)),
  status: (string-ascii 16), ;; pending, approved, rejected, expired
  expiration-date: uint,
  renewal-count: uint,
  protection-countries: (list 10 (string-ascii 32))
})

;; Ownership transfers
(define-map ownership-transfers { ip-id: uint, transfer-id: uint } {
  from-owner: principal,
  to-owner: principal,
  transfer-timestamp: uint,
  transfer-price: uint,
  is-completed: bool
})

(define-data-var next-transfer-id uint u1)

;; Prior art database
(define-map prior-art uint {
  ip-id: uint,
  publication-date: uint,
  author: principal,
  content-hash: (buff 32),
  description: (string-ascii 512),
  is-verified: bool
})

;; Patent classifications
(define-map patent-classifications uint {
  classification-code: (string-ascii 32),
  description: (string-ascii 256),
  parent-classification: (optional uint)
})

;; Register new IP
(define-public (register-ip
    (title (string-ascii 256))
    (description (string-ascii 1024))
    (ip-type (string-ascii 32))
    (content-hash (buff 32))
    (metadata-uri (optional (string-ascii 256)))
    (protection-countries (list 10 (string-ascii 32)))
    (expiration-years uint)
  )
  (let
    (
      (ip-id (var-get next-ip-id))
      (expiration-date (+ block-height (* expiration-years u52560))) ;; Approximate blocks per year
    )
    (asserts! (> (len title) u0) err-invalid-data)
    (asserts! (> (len description) u0) err-invalid-data)
    (asserts! (> expiration-years u0) err-invalid-data)
    
    (map-set ip-registrations ip-id {
      title: title,
      description: description,
      ip-type: ip-type,
      owner: tx-sender,
      creation-timestamp: block-height,
      registration-timestamp: block-height,
      content-hash: content-hash,
      metadata-uri: metadata-uri,
      status: "pending",
      expiration-date: expiration-date,
      renewal-count: u0,
      protection-countries: protection-countries
    })
    
    (var-set next-ip-id (+ ip-id u1))
    (ok ip-id)
  )
)

;; Transfer IP ownership
(define-public (transfer-ownership (ip-id uint) (new-owner principal) (transfer-price uint))
  (let
    (
      (ip-data (unwrap! (map-get? ip-registrations ip-id) err-ip-not-found))
      (transfer-id (var-get next-transfer-id))
    )
    (asserts! (is-eq tx-sender (get owner ip-data)) err-unauthorized)
    (asserts! (not (is-eq tx-sender new-owner)) err-invalid-data)
    
    ;; Record transfer
    (map-set ownership-transfers { ip-id: ip-id, transfer-id: transfer-id } {
      from-owner: tx-sender,
      to-owner: new-owner,
      transfer-timestamp: block-height,
      transfer-price: transfer-price,
      is-completed: true
    })
    
    ;; Update IP ownership
    (map-set ip-registrations ip-id (merge ip-data { owner: new-owner }))
    
    (var-set next-transfer-id (+ transfer-id u1))
    (ok transfer-id)
  )
)

;; Renew IP registration
(define-public (renew-registration (ip-id uint) (additional-years uint))
  (let
    (
      (ip-data (unwrap! (map-get? ip-registrations ip-id) err-ip-not-found))
      (new-expiration (+ (get expiration-date ip-data) (* additional-years u52560)))
    )
    (asserts! (is-eq tx-sender (get owner ip-data)) err-unauthorized)
    (asserts! (> additional-years u0) err-invalid-data)
    
    (map-set ip-registrations ip-id (merge ip-data {
      expiration-date: new-expiration,
      renewal-count: (+ (get renewal-count ip-data) u1)
    }))
    
    (ok new-expiration)
  )
)

;; Add prior art
(define-public (add-prior-art (ip-id uint) (content-hash (buff 32)) (description (string-ascii 512)))
  (let
    (
      (ip-data (unwrap! (map-get? ip-registrations ip-id) err-ip-not-found))
      (prior-art-id (var-get next-ip-id))
    )
    (asserts! (is-eq tx-sender (get owner ip-data)) err-unauthorized)
    
    (map-set prior-art prior-art-id {
      ip-id: ip-id,
      publication-date: block-height,
      author: tx-sender,
      content-hash: content-hash,
      description: description,
      is-verified: false
    })
    
    (ok prior-art-id)
  )
)

;; Update IP status (admin function)
(define-public (update-ip-status (ip-id uint) (new-status (string-ascii 16)))
  (let
    (
      (ip-data (unwrap! (map-get? ip-registrations ip-id) err-ip-not-found))
    )
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    
    (map-set ip-registrations ip-id (merge ip-data { status: new-status }))
    (ok true)
  )
)

;; Read-only functions
(define-read-only (get-ip-registration (ip-id uint))
  (map-get? ip-registrations ip-id)
)

(define-read-only (get-ownership-transfer (ip-id uint) (transfer-id uint))
  (map-get? ownership-transfers { ip-id: ip-id, transfer-id: transfer-id })
)

(define-read-only (get-prior-art (prior-art-id uint))
  (map-get? prior-art prior-art-id)
)

(define-read-only (is-ip-valid (ip-id uint))
  (match (map-get? ip-registrations ip-id)
    ip-data (and 
      (is-eq (get status ip-data) "approved")
      (> (get expiration-date ip-data) block-height)
    )
    false
  )
)

(define-read-only (get-ip-by-hash (content-hash (buff 32)))
  ;; Simplified - would need proper indexing in practice
  (ok "Hash lookup not implemented - requires indexing")
)

;; Verify IP ownership
(define-read-only (verify-ownership (ip-id uint) (claimed-owner principal))
  (match (map-get? ip-registrations ip-id)
    ip-data (is-eq (get owner ip-data) claimed-owner)
    false
  )
)


;; title: ip-registration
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

