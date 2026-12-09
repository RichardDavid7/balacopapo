cmake_minimum_required(VERSION 3.18.1)
project(balacopapo_rnnoise C)

include(FetchContent)
if(POLICY CMP0169)
    cmake_policy(SET CMP0169 OLD)
endif()

# Xiph.Org RNNoise (commit clássico autossuficiente com pesos em src/rnn_data.c, BSD-3-Clause)
FetchContent_Declare(
    xiph_rnnoise
    URL https://github.com/xiph/rnnoise/archive/1cbdbcf1283499bbb2230a6b0f126eb9b236defd.tar.gz
)
FetchContent_GetProperties(xiph_rnnoise)
if(NOT xiph_rnnoise_POPULATED)
    FetchContent_Populate(xiph_rnnoise)
endif()

add_library(
    balacopapo_rnnoise
    SHARED
    rnnoise_jni.c
    ${xiph_rnnoise_SOURCE_DIR}/src/denoise.c
    ${xiph_rnnoise_SOURCE_DIR}/src/rnn.c
    ${xiph_rnnoise_SOURCE_DIR}/src/rnn_data.c
    ${xiph_rnnoise_SOURCE_DIR}/src/pitch.c
    ${xiph_rnnoise_SOURCE_DIR}/src/celt_lpc.c
    ${xiph_rnnoise_SOURCE_DIR}/src/kiss_fft.c
)

target_include_directories(
    balacopapo_rnnoise
    PRIVATE
    ${xiph_rnnoise_SOURCE_DIR}/include
    ${xiph_rnnoise_SOURCE_DIR}/src
)

target_compile_options(
    balacopapo_rnnoise
    PRIVATE
    -O3
    -Wno-unused-variable
    -Wno-sign-compare
    -Wno-unused-function
)

target_link_libraries(
    balacopapo_rnnoise
    PRIVATE
    m
)
