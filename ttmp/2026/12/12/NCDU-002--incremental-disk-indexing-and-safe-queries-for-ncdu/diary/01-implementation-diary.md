---
Title: Implementation diary
Ticket: NCDU-002
Status: active
Topics:
    - disk-usage
    - filesystem
    - js-api
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Design checkpoint and next experiment"
LastUpdated: 2026-12-12T18:15:00.242403748-05:00
WhatFor: ""
WhenToUse: ""
---
# Implementation diary

## 2026-12-12 · Design checkpoint

At d9cdf15 the loop in writeIndex slices arrays without ending the actor turn. The NCDU-003 probe also reproduces an incomplete propagation of directory errors. Start with these as regression tests.

Implementation is pending. Record the first test result here, including the exact failure if it disagrees with this design.
