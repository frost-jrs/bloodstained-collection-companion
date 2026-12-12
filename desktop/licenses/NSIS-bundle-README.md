# Portable launcher components and provenance

This is a project provenance note, not an upstream license or README.

## Actual NSIS toolsets

- electron-builder 26.18.0 uses the default legacy toolsets below.
- Compiler/stubs: electron-builder-binaries nsis-3.0.4.1.
- Plugin package: electron-builder-binaries nsis-resources-3.4.1.
- NSIS-LICENSE.txt is copied verbatim from the actual compiler toolset's COPYING,
  copyright 1999-2018 Contributors, including the complete compression terms
  and the LZMA linking exception.
- Copied license SHA-256:
  3c8de989f6504d52f5f8dfafedb6668cd47201f5d01f1319570727c091425dd6
- Toolset releases:
  https://github.com/electron-userland/electron-builder-binaries/releases/tag/nsis-3.0.4.1
  https://github.com/electron-userland/electron-builder-binaries/releases/tag/nsis-resources-3.4.1
- NSIS source: https://github.com/NSIS-Dev/nsis/tree/v304
- Upstream license: https://nsis.sourceforge.io/License

The launcher uses NSIS System and the community plug-ins below.

## StdUtils

- Actual plugin version: 1.1.4.0.
- Actual binary copyright: 2004-2018 LoRd_MuldeR <mulder2@gmx.de>.
- StdUtils-LGPL.txt, StdUtils-LGPL_CLARIFICATION.txt, and StdUtils-ReadMe.txt
  are verbatim upstream texts downloaded on 2026-12-12.
- Source: https://github.com/lordmulder/stdutils
- Original text URLs:
  https://raw.githubusercontent.com/lordmulder/stdutils/master/LGPL.txt
  https://raw.githubusercontent.com/lordmulder/stdutils/master/LGPL_CLARIFICATION.txt
  https://raw.githubusercontent.com/lordmulder/stdutils/master/ReadMe.txt

The upstream clarification explains redistribution of unmodified plug-in DLLs
through the NSIS plug-in interface. The upstream ReadMe contains its own
copyright date; the actual bundled binary version and copyright are stated above.

## Nsis7z

- Actual plugin file/product version: 19.00.0.0.
- Actual binary copyright: 1999-2016 Igor Pavlov, Nik Medved, Marek Mizanin,
  Stuart Welch.
- Upstream source and binary package:
  https://nsis.sourceforge.io/Nsis7z_plug-in
  https://nsis.sourceforge.io/mediawiki/images/6/69/Nsis7z_19.00.7z
- Upstream states that the plug-in follows the 7-Zip source code license:
  https://www.7-zip.org/license.txt

The downloaded plugin toolset does not supply a separate Nsis7z license text.
The complete LGPL 2.1 text is retained as StdUtils-LGPL.txt; this note retains
Nsis7z attribution, version, and upstream source/package references.

## electron-builder

electron-builder-LICENSE.txt is copied verbatim from the installed
26.18.0 package. It covers the builder's generated launcher template code,
independently of the licenses of the compiler and plug-ins.

Source: https://github.com/electron-userland/electron-builder/tree/v26.18.0
