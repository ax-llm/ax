@PACKAGE_INIT@

include(CMakeFindDependencyMacro)
find_dependency(Threads)
if(@AXLLM_CONFIG_USES_CURL@)
  find_dependency(CURL)
endif()
if(@AXLLM_CONFIG_USES_OPENSSL@)
  find_dependency(OpenSSL)
endif()
if(@AXLLM_ENABLE_REALTIME@)
  find_dependency(ixwebsocket CONFIG)
endif()
include("${CMAKE_CURRENT_LIST_DIR}/axllmTargets.cmake")
