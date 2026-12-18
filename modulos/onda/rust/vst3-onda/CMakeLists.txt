# ONDA Ambient — plugin VST3 (Windows / Linux / macOS)
# Gera ONDAAmbient.vst3 com o núcleo ONDA (Rust) embutido e estático.
cmake_minimum_required(VERSION 3.20)
project(onda_ambient VERSION 2.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# ── SDK ──────────────────────────────────────────────────────────────────────
# Estrutura esperada (baixe os 5 repositórios oficiais da Steinberg):
#   vst3sdk/                                   ← https://github.com/steinbergmedia/vst3sdk  (principal)
#   vst3sdk/pluginterfaces/                    ← https://github.com/steinbergmedia/vst3_pluginterfaces
#   vst3sdk/base/                              ← https://github.com/steinbergmedia/vst3_base
#   vst3sdk/public.sdk/source/                 ← https://github.com/steinbergmedia/vst3_public_sdk (source/)
# O caminho pode ser passado com -DVST3_SDK=/caminho/para/vst3sdk
if(NOT VST3_SDK)
  set(VST3_SDK "${CMAKE_CURRENT_SOURCE_DIR}/vst3sdk" CACHE PATH "Caminho do VST3 SDK")
endif()
if(NOT EXISTS "${VST3_SDK}/pluginterfaces/vst/ivstaudioprocessor.h")
  message(FATAL_ERROR "VST3 SDK não encontrado em ${VST3_SDK}. Veja rust/vst3-onda/README.md")
endif()

# ── Núcleo Rust (biblioteca estática) ────────────────────────────────────────
set(ONDA_LIB "${CMAKE_CURRENT_SOURCE_DIR}/../target/release/onda${CMAKE_STATIC_LIBRARY_SUFFIX}")
set(ONDA_LIB_DEBUG "${CMAKE_CURRENT_SOURCE_DIR}/../target/debug/onda${CMAKE_STATIC_LIBRARY_SUFFIX}")
if(NOT EXISTS "${ONDA_LIB}" AND NOT EXISTS "${ONDA_LIB_DEBUG}")
  message(FATAL_ERROR "Compile o núcleo primeiro:  cd rust && cargo build --release")
endif()

file(GLOB_RECURSE ONDA_SDK_SRC
  "${VST3_SDK}/pluginterfaces/base/*.cpp"
  "${VST3_SDK}/pluginterfaces/gui/*.cpp"
  "${VST3_SDK}/base/source/*.cpp"
  "${VST3_SDK}/public.sdk/source/common/*.cpp"
  "${VST3_SDK}/public.sdk/source/main/*.cpp"
)
set(ONDA_VST_SRC
  source/onda_vst3.cpp
  "${VST3_SDK}/public.sdk/source/vst/vstaudioeffect.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstcomponent.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstcomponentbase.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vsteditcontroller.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstbus.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstinitiids.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstparameters.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstpresetfile.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstrepresentation.cpp"
  "${VST3_SDK}/public.sdk/source/vst/vstnoteexpressiontypes.cpp"
  "${VST3_SDK}/public.sdk/source/vst/utility/stringconvert.cpp"
  "${VST3_SDK}/public.sdk/source/vst/utility/uidefinitions.cpp"
  "${VST3_SDK}/public.sdk/source/vst/utility/uid.cpp"
  "${VST3_SDK}/public.sdk/source/vst/utility/systemtime.cpp"
  "${VST3_SDK}/public.sdk/source/vst/utility/testing.cpp"
)

if(WIN32)
  list(FILTER ONDA_SDK_SRC EXCLUDE REGEX ".*(linuxmain|macmain|macexport|moduleinit).*")
  add_library(ONDAAmbient SHARED ${ONDA_VST_SRC} ${ONDA_SDK_SRC})
  target_link_libraries(ONDAAmbient PRIVATE "${ONDA_LIB}" ws2_32 winmm user32 ole32 advapi32 shell32)
  set_target_properties(ONDAAmbient PROPERTIES OUTPUT_NAME "ONDAAmbient" SUFFIX ".vst3")
elseif(APPLE)
  list(FILTER ONDA_SDK_SRC EXCLUDE REGEX ".*(linuxmain|dllmain|moduleinit).*")
  add_library(ONDAAmbient SHARED ${ONDA_VST_SRC} ${ONDA_SDK_SRC})
  target_link_libraries(ONDAAmbient PRIVATE "${ONDA_LIB}" pthread dl m)
  set_target_properties(ONDAAmbient PROPERTIES BUNDLE TRUE MACOSX_BUNDLE TRUE OUTPUT_NAME "ONDAAmbient")
else()
  list(FILTER ONDA_SDK_SRC EXCLUDE REGEX ".*(macmain|macexport|dllmain).*")
  add_library(ONDAAmbient SHARED ${ONDA_VST_SRC} ${ONDA_SDK_SRC})
  target_link_libraries(ONDAAmbient PRIVATE "${ONDA_LIB}" pthread dl m)
  set_target_properties(ONDAAmbient PROPERTIES OUTPUT_NAME "ONDAAmbient")
endif()

target_include_directories(ONDAAmbient PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}" "${VST3_SDK}")
target_compile_definitions(ONDAAmbient PRIVATE RELEASE=1)
if(MSVC)
  target_compile_options(ONDAAmbient PRIVATE /w /bigobj)
else()
  target_compile_options(ONDAAmbient PRIVATE -w)
  target_compile_options(ONDAAmbient PRIVATE -fvisibility=hidden)
endif()
set_target_properties(ONDAAmbient PROPERTIES CXX_VISIBILITY_PRESET hidden VISIBILITY_INLINES_HIDDEN ON)

# ── Empacotamento .vst3 ──────────────────────────────────────────────────────
set(BUNDLE "${CMAKE_BINARY_DIR}/ONDAAmbient.vst3/Contents")
if(WIN32)
  set(ARCH "x86_64-win")
  set(BIN_NAME "ONDAAmbient.vst3")
elseif(APPLE)
  set(ARCH "MacOS")
  set(BIN_NAME "ONDAAmbient")
else()
  set(ARCH "x86_64-linux")
  set(BIN_NAME "ONDAAmbient.so")
endif()
add_custom_command(TARGET ONDAAmbient POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E make_directory "${BUNDLE}/${ARCH}"
  COMMAND ${CMAKE_COMMAND} -E copy "$<TARGET_FILE:ONDAAmbient>" "${BUNDLE}/${ARCH}/${BIN_NAME}"
  COMMAND ${CMAKE_COMMAND} -E copy_if_different "${CMAKE_CURRENT_SOURCE_DIR}/moduleinfo.json" "${BUNDLE}/moduleinfo.json"
  COMMENT "Empacotando ${BUNDLE}/${ARCH}/${BIN_NAME}"
)
